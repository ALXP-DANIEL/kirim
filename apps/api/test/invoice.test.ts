import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sampleInvoice } from '../src/dev-stack.ts'
import { type Line, NewInvoice, totals } from '../src/invoice.ts'
import { formatSen, parseDecimal } from '../src/money.ts'
import { decrypt, encrypt } from '../src/secrets.ts'

const line = (quantity: string, unitPrice: string, taxPercent = 0): Line => ({
  description: 'x',
  classification: '022',
  quantity,
  unitPrice,
  taxType: taxPercent ? '02' : '06',
  taxPercent,
})

describe('money', () => {
  it('reads and writes exact amounts', () => {
    expect(parseDecimal('0.1', 2) + parseDecimal('0.2', 2)).toBe(30n)
    expect([0n, 5n, 1234567n].map(formatSen)).toEqual(['0.00', '0.05', '12345.67'])
  })
  it.each(['1.234', '-1', '1e3', '', ' 1', '1.'])('refuses %j', (t) => expect(() => parseDecimal(t, 2)).toThrow())
})

describe('totals', () => {
  it('rounds half a sen up, per line', () => {
    expect(totals([line('0.5', '0.01')]).net).toBe(1n)
    expect(totals([line('1', '0.25', 6)]).tax).toBe(2n) // 1.5 sen
  })
  it('keeps the sum of the lines equal to the total', () => {
    const t = totals(Array.from({ length: 3 }, () => line('1', '0.09', 6))) // 0.54 sen tax each
    expect(t.tax).toBe(3n)
    expect(t.total).toBe(t.lines.reduce((s, l) => s + l.net + l.tax, 0n))
  })
  it('handles the sample', () => {
    const t = totals(sampleInvoice().lines)
    expect([t.net, t.tax, t.total].map(formatSen)).toEqual(['45.50', '2.25', '47.75'])
  })
})

describe('checks on a new invoice', () => {
  const problem = (change: (i: any) => void) => {
    const i = structuredClone(sampleInvoice())
    change(i)
    return NewInvoice.safeParse(i).error?.issues[0]?.path.join('.')
  }
  it('takes the sample', () => expect(problem(() => {})).toBeUndefined())
  it('names the wrong field', () => {
    expect(problem((i) => (i.lines[0].unitPrice = '12.505'))).toBe('lines.0.unitPrice')
    expect(problem((i) => (i.lines[0].quantity = '0'))).toBe('lines.0.quantity')
    expect(problem((i) => (i.lines[1].taxPercent = 6))).toBe('lines.1.taxPercent')
    expect(problem((i) => (i.buyer.phone = '0387654321'))).toBe('buyer.phone')
    expect(problem((i) => (i.lines = []))).toBe('lines')
  })
})

it('a secret opens only for its own company', () => {
  const key = randomBytes(32)
  const sealed = encrypt('hello', key, 'company-1')
  expect(sealed).not.toContain('hello')
  expect(decrypt(sealed, key, 'company-1')).toBe('hello')
  expect(() => decrypt(sealed, key, 'company-2')).toThrow()
})
