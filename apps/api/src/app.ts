import 'reflect-metadata'
import {
  BadRequestException,
  Body,
  type CanActivate,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { Db } from './db.ts'
import { NewInvoice } from './invoice.ts'
import { InvoicesService } from './invoices.service.ts'
import { sha256 } from './secrets.ts'

/** Turns "Authorization: Bearer <api key>" into a company. */
@Injectable()
class ApiKeyGuard implements CanActivate {
  constructor(@Inject(Db) private readonly db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest()
    const key = /^Bearer (\S{20,200})$/.exec(req.headers.authorization ?? '')?.[1]
    if (key) {
      const { rows } = await this.db.pool.query('select company_for_key($1) as id', [sha256(key)])
      req.companyId = rows[0].id
    }
    if (!req.companyId) throw new UnauthorizedException()
    return true
  }
}
const Company = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().companyId)

@Controller('invoices')
@UseGuards(ApiKeyGuard)
class InvoicesController {
  constructor(@Inject(InvoicesService) private readonly invoices: InvoicesService) {}

  @Post()
  @HttpCode(202) // saved and queued, LHDN has not said yes yet
  create(@Company() company: string, @Headers('idempotency-key') key: string, @Body() body: unknown) {
    if (!/^[\w-]{8,100}$/.test(key ?? '')) throw new BadRequestException('Send an Idempotency-Key of 8 to 100 characters')
    const parsed = NewInvoice.safeParse(body)
    if (!parsed.success)
      throw new BadRequestException({
        message: 'Some fields are wrong',
        fields: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      })
    return this.invoices.create(company, key, parsed.data)
  }

  @Get()
  list(@Company() company: string) {
    return this.invoices.list(company)
  }

  @Get(':id')
  get(@Company() company: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(company, id)
  }

  @Post(':id/retry')
  @HttpCode(202)
  retry(@Company() company: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.retry(company, id)
  }
}

export async function createApi(db: Db) {
  @Module({ controllers: [InvoicesController], providers: [{ provide: Db, useValue: db }, InvoicesService, ApiKeyGuard] })
  class AppModule {}
  return NestFactory.create(AppModule, { logger: ['error', 'warn'] })
}
