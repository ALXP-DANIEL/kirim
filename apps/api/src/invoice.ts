import { z } from 'zod'
import { divRound, formatSen, parseDecimal, type Sen } from './money.ts'

const text = (max: number) => z.string().trim().min(1).max(max)

const decimal = (places: number) =>
  z.string().refine((v) => {
    try {
      return parseDecimal(v, places) > 0n
    } catch {
      return false
    }
  }, `must be text like "12.50", above 0, with at most ${places} decimals`)

export const Address = z.object({
  line: text(150),
  city: text(50),
  postcode: z.string().regex(/^\d{5}$/),
  state: z.string().regex(/^(0[1-9]|1[0-7])$/, 'LHDN state code, 01 to 17'),
  country: z.literal('MYS').default('MYS'),
})

const party = {
  name: text(300),
  tin: z.string().regex(/^[A-Z0-9]{5,14}$/),
  idType: z.enum(['BRN', 'NRIC', 'PASSPORT', 'ARMY']),
  idValue: text(20),
  phone: z.string().regex(/^\+\d{8,15}$/, 'like +60312345678'),
  address: Address,
}
const idLength = (p: { idType: string; idValue: string }) => p.idType === 'BRN' || p.idValue.length <= 12

export const Buyer = z.object(party).refine(idLength, { path: ['idValue'], message: 'at most 12 characters' })
export const Supplier = z.object({
  ...party,
  sst: text(35).optional(),
  msic: z.string().regex(/^\d{5}$/),
  activity: text(300),
})
export type Buyer = z.infer<typeof Buyer>
export type Supplier = z.infer<typeof Supplier>

export const Line = z
  .object({
    description: text(300),
    classification: z.string().regex(/^\d{3}$/, 'LHDN classification code, 3 digits'),
    quantity: decimal(3),
    unitPrice: decimal(2),
    /** 01 sales tax, 02 service tax, 06 not applicable */
    taxType: z.enum(['01', '02', '06']),
    taxPercent: z.number().min(0).max(100).multipleOf(0.01).default(0),
  })
  .refine((l) => (l.taxType === '06') === (l.taxPercent === 0), {
    path: ['taxPercent'],
    message: 'must be 0 for tax type 06, and above 0 for the others',
  })
export type Line = z.infer<typeof Line>

export const NewInvoice = z.object({ buyer: Buyer, lines: z.array(Line).min(1).max(200) })
export type NewInvoice = z.infer<typeof NewInvoice>

export interface Totals {
  lines: { net: Sen; tax: Sen }[]
  net: Sen
  tax: Sen
  total: Sen
}

/** Each line is rounded first, then added. So the printed lines always add up to the printed total. */
export function totals(lines: Line[]): Totals {
  const each = lines.map((l) => {
    const net = divRound(parseDecimal(l.quantity, 3) * parseDecimal(l.unitPrice, 2), 1000n)
    const tax = divRound(net * BigInt(Math.round(l.taxPercent * 100)), 10_000n)
    return { net, tax }
  })
  const net = each.reduce((s, l) => s + l.net, 0n)
  const tax = each.reduce((s, l) => s + l.tax, 0n)
  return { lines: each, net, tax, total: net + tax }
}

// UBL as JSON: every value is a list of { _: value, attribute: ... }
const v = (value: string | number, attrs: Record<string, string> = {}) => [{ _: value, ...attrs }]
const rm = (sen: Sen) => v(Number(formatSen(sen)), { currencyID: 'MYR' })

function partyUbl(p: Buyer | Supplier) {
  const id = (scheme: string, value: string) => ({ ID: v(value, { schemeID: scheme }) })
  return {
    ...('msic' in p ? { IndustryClassificationCode: v(p.msic, { name: p.activity }) } : {}),
    PartyIdentification: [
      id('TIN', p.tin),
      id(p.idType, p.idValue),
      id('SST', ('sst' in p && p.sst) || 'NA'),
      id('TTX', 'NA'),
    ],
    PostalAddress: [
      {
        CityName: v(p.address.city),
        PostalZone: v(p.address.postcode),
        CountrySubentityCode: v(p.address.state),
        AddressLine: [{ Line: v(p.address.line) }],
        Country: [{ IdentificationCode: v(p.address.country, { listID: 'ISO3166-1', listAgencyID: '6' }) }],
      },
    ],
    PartyLegalEntity: [{ RegistrationName: v(p.name) }],
    Contact: [{ Telephone: v(p.phone) }],
  }
}

function taxCategory(type: string, percent: number) {
  return [
    {
      ID: v(type),
      Percent: v(percent),
      TaxScheme: [{ ID: v('OTH', { schemeID: 'UN/ECE 5153', schemeAgencyID: '6' }) }],
    },
  ]
}

/** The document LHDN gets, version 1.0 (no digital signature check yet). */
export function toUbl(number: string, supplier: Supplier, invoice: NewInvoice, now: Date): string {
  const sum = totals(invoice.lines)
  const iso = now.toISOString()
  const groups = new Map<string, { type: string; percent: number; net: Sen; tax: Sen }>()
  invoice.lines.forEach((l, i) => {
    const key = `${l.taxType}/${l.taxPercent}`
    const g = groups.get(key) ?? { type: l.taxType, percent: l.taxPercent, net: 0n, tax: 0n }
    groups.set(key, { ...g, net: g.net + sum.lines[i]!.net, tax: g.tax + sum.lines[i]!.tax })
  })
  const subtotal = (g: { type: string; percent: number; net: Sen; tax: Sen }) => ({
    TaxableAmount: rm(g.net),
    TaxAmount: rm(g.tax),
    TaxCategory: taxCategory(g.type, g.percent),
  })
  return JSON.stringify({
    _D: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
    _A: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
    _B: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
    Invoice: [
      {
        ID: v(number),
        IssueDate: v(iso.slice(0, 10)),
        IssueTime: v(`${iso.slice(11, 19)}Z`),
        InvoiceTypeCode: v('01', { listVersionID: '1.0' }),
        DocumentCurrencyCode: v('MYR'),
        AccountingSupplierParty: [{ Party: [partyUbl(supplier)] }],
        AccountingCustomerParty: [{ Party: [partyUbl(invoice.buyer)] }],
        TaxTotal: [{ TaxAmount: rm(sum.tax), TaxSubtotal: [...groups.values()].map(subtotal) }],
        LegalMonetaryTotal: [
          {
            LineExtensionAmount: rm(sum.net),
            TaxExclusiveAmount: rm(sum.net),
            TaxInclusiveAmount: rm(sum.total),
            PayableAmount: rm(sum.total),
          },
        ],
        InvoiceLine: invoice.lines.map((l, i) => ({
          ID: v(String(i + 1)),
          InvoicedQuantity: v(Number(l.quantity), { unitCode: 'C62' }),
          LineExtensionAmount: rm(sum.lines[i]!.net),
          TaxTotal: [
            {
              TaxAmount: rm(sum.lines[i]!.tax),
              TaxSubtotal: [subtotal({ type: l.taxType, percent: l.taxPercent, ...sum.lines[i]! })],
            },
          ],
          Item: [
            {
              CommodityClassification: [{ ItemClassificationCode: v(l.classification, { listID: 'CLASS' }) }],
              Description: v(l.description),
            },
          ],
          Price: [{ PriceAmount: rm(parseDecimal(l.unitPrice, 2)) }],
          ItemPriceExtension: [{ Amount: rm(sum.lines[i]!.net) }],
        })),
      },
    ],
  })
}
