import type { Buyer } from './invoice.ts'

export const address = { line: '1 Jalan Contoh', city: 'Shah Alam', postcode: '40000', state: '10', country: 'MYS' as const }
const buyer = (name: string, tin: string): Buyer => ({
  name, tin, idType: 'BRN', idValue: '202007654321', phone: '+60387654321', address: { ...address, line: '2 Jalan Rekaan' },
})

/** The pretend LHDN reacts to the first letter of the tax number: L loses the reply, X does not exist. */
export const DEMO_BUYERS = [
  buyer('Kedai Buku Rekaan Sdn Bhd', 'C20000000020'),
  buyer('Demo: LHDN loses the reply', 'L20000000030'),
  buyer('Demo: buyer does not exist', 'X0000000000'),
]
