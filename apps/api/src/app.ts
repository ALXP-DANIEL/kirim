import 'reflect-metadata'
import {
  BadRequestException,
  Body,
  type CanActivate,
  Controller,
  createParamDecorator,
  Delete,
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Injectable,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { NestFactory, Reflector } from '@nestjs/core'
import { z } from 'zod'
import { Db } from './db.ts'
import { startDemo } from './demo-company.ts'
import { NewInvoice } from './invoice.ts'
import { InvoicesService } from './invoices.service.ts'
import { type Caller, PeopleService } from './people.service.ts'

export interface ApiOptions {
  /** set to let anybody start a demo company */
  demoKey?: Buffer
  /** the screens show this to tell us the address of the visitor. Nobody else is believed. */
  internalKey?: string
}
const Ip = createParamDecorator((_: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest().visitorIp)

const OwnerOnly = () => SetMetadata('ownerOnly', true)
const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): Caller => ctx.switchToHttp().getRequest().caller)
const bearer = (header?: string) => /^Bearer (\S{20,200})$/.exec(header ?? '')?.[1]

/** "Authorization: Bearer ..." with an API key or a login. */
@Injectable()
class CallerGuard implements CanActivate {
  constructor(
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest()
    const token = bearer(req.headers.authorization)
    req.caller = token && (await this.people.whoIs(token))
    if (!req.caller) throw new UnauthorizedException()
    const ownerOnly = this.reflector.getAllAndOverride('ownerOnly', [ctx.getHandler(), ctx.getClass()])
    if (ownerOnly && req.caller.role !== 'owner') throw new ForbiddenException('Only the owner can do this')
    return true
  }
}

function check<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const r = schema.safeParse(value)
  if (r.success) return r.data
  throw new BadRequestException({
    message: 'Some fields are wrong',
    fields: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  })
}

const STATUSES = ['queued', 'submitted', 'valid', 'cancelling', 'invalid', 'cancelled', 'rejected', 'needs_attention']
const ListQuery = z.object({
  status: z
    .string()
    .refine((s) => s.split(',').every((x) => STATUSES.includes(x)), 'unknown status')
    .optional(),
  search: z.string().trim().max(100).optional(),
  after: z.uuid().optional(),
})
const Login = z.object({ email: z.string().max(200), password: z.string().max(200) })
const NewStaff = z.object({
  email: z.email().max(200),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(10, 'at least 10 characters').max(200),
})
const Cancel = z.object({ reason: z.string().trim().min(3).max(300) })
const NewKey = z.object({ label: z.string().trim().min(1).max(50) })

@Controller()
class LoginController {
  constructor(
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(Db) private readonly db: Db,
    @Inject('options') private readonly options: ApiOptions,
  ) {}

  @Post('demo')
  async demo(@Ip() ip: string) {
    if (!this.options.demoKey) throw new NotFoundException()
    const made = await startDemo(this.db, this.invoices, this.options.demoKey, ip)
    if (!made) throw new HttpException('Many people are trying the demo. Please come back in an hour.', 429)
    return made
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown, @Ip() ip: string) {
    const { email, password } = check(Login, body)
    return this.people.login(email, password, ip)
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Headers('authorization') header: string) {
    const token = bearer(header)
    if (token) await this.people.logout(token)
  }

  @Get('me')
  @UseGuards(CallerGuard)
  me(@Me() me: Caller) {
    return { name: me.name, email: me.email, role: me.role, companyName: me.companyName, demoUntil: me.demoUntil ?? null }
  }
}

@Controller('invoices')
@UseGuards(CallerGuard)
class InvoicesController {
  constructor(@Inject(InvoicesService) private readonly invoices: InvoicesService) {}

  @Post()
  @HttpCode(202) // saved and queued, LHDN has not said yes yet
  create(@Me() me: Caller, @Headers('idempotency-key') key: string, @Body() body: unknown) {
    if (!/^[\w-]{8,100}$/.test(key ?? '')) throw new BadRequestException('Send an Idempotency-Key of 8 to 100 characters')
    return this.invoices.create(me.companyId, key, check(NewInvoice, body), me.name)
  }

  @Get()
  list(@Me() me: Caller, @Query() query: unknown) {
    return this.invoices.list(me.companyId, check(ListQuery, query))
  }

  @Get('summary')
  summary(@Me() me: Caller) {
    return this.invoices.summary(me.companyId)
  }

  @Get('buyers')
  buyers(@Me() me: Caller) {
    return this.invoices.buyers(me.companyId)
  }

  @Get(':id')
  get(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(me.companyId, id)
  }

  @Post(':id/retry')
  @HttpCode(202)
  retry(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.retry(me.companyId, id, me.name)
  }

  @Post(':id/cancel')
  @HttpCode(202)
  @OwnerOnly()
  cancel(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.invoices.cancel(me.companyId, id, check(Cancel, body).reason, me.name)
  }
}

@Controller('company')
@UseGuards(CallerGuard)
@OwnerOnly()
class CompanyController {
  constructor(@Inject(PeopleService) private readonly people: PeopleService) {}

  @Get('team')
  team(@Me() me: Caller) {
    return this.people.team(me.companyId)
  }
  @Post('team')
  addStaff(@Me() me: Caller, @Body() body: unknown) {
    return this.people.addStaff(me.companyId, check(NewStaff, body))
  }
  @Delete('team/:id')
  @HttpCode(204)
  removeStaff(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.removeStaff(me.companyId, id)
  }
  @Get('keys')
  keys(@Me() me: Caller) {
    return this.people.keys(me.companyId)
  }
  @Post('keys')
  addKey(@Me() me: Caller, @Body() body: unknown) {
    return this.people.addKey(me.companyId, check(NewKey, body).label)
  }
  @Delete('keys/:id')
  @HttpCode(204)
  removeKey(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.removeKey(me.companyId, id)
  }
}

export async function createApi(db: Db, options: ApiOptions = {}) {
  @Module({
    controllers: [LoginController, InvoicesController, CompanyController],
    providers: [
      { provide: Db, useValue: db },
      { provide: 'options', useValue: options },
      InvoicesService,
      PeopleService,
      CallerGuard,
    ],
  })
  class AppModule {}
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] })
  app.use((req: any, _: unknown, next: () => void) => {
    const trusted = options.internalKey && req.headers['x-kirim-key'] === options.internalKey
    // x-real-ip is written by Vercel itself, a visitor cannot choose it there
    req.visitorIp = String((trusted && req.headers['x-kirim-ip']) || req.headers['x-real-ip'] || req.socket?.remoteAddress || '')
    next()
  })
  return app
}
