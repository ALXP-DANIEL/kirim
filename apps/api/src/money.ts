// Money is whole sen in a BigInt. Never a float: 0.1 + 0.2 is not 0.3.
export type Sen = bigint

/** "12.5" -> 1250n when places is 2. Refuses more digits than allowed instead of rounding silently. */
export function parseDecimal(text: string, places: number): bigint {
  const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(text)
  if (!m || (m[2]?.length ?? 0) > places) throw new Error(`"${text}" is not a number with at most ${places} decimals`)
  return BigInt(m[1]! + (m[2] ?? '').padEnd(places, '0'))
}

export function formatSen(sen: Sen): string {
  const s = sen.toString().padStart(3, '0')
  return `${s.slice(0, -2)}.${s.slice(-2)}`
}

/** Half a sen goes up. Only for amounts that are not negative. */
export const divRound = (a: bigint, b: bigint): bigint => (a + b / 2n) / b
