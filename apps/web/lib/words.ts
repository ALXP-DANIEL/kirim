type Tone = 'good' | 'wait' | 'bad' | 'soft'

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: 'Sending', tone: 'wait' },
  submitted: { label: 'LHDN is checking', tone: 'wait' },
  valid: { label: 'Valid', tone: 'good' },
  invalid: { label: 'Invalid', tone: 'bad' },
  rejected: { label: 'Not accepted', tone: 'bad' },
  needs_attention: { label: 'Needs you', tone: 'bad' },
  cancelling: { label: 'Cancelling', tone: 'wait' },
  cancelled: { label: 'Cancelled', tone: 'soft' },
}
export const status = (s: string) => STATUS[s] ?? { label: s, tone: 'soft' as const }
export const TONE: Record<Tone, string> = { good: 'text-good', wait: 'text-wait', bad: 'text-bad', soft: 'text-soft' }

export const EVENTS: Record<string, string> = {
  created: 'Created',
  sending: 'Sent to LHDN',
  'sending again': 'Sent again, LHDN did not have it',
  'trying later': 'No clear result, trying again soon',
  'found at LHDN, not sending again': 'LHDN already had it, so not sent twice',
  submitted: 'LHDN received it',
  valid: 'Valid',
  invalid: 'LHDN found a problem',
  rejected: 'LHDN did not accept it',
  needs_attention: 'Stopped trying',
  'retry asked': 'Asked to try again',
  'cancel asked': 'Cancel asked',
  'could not cancel': 'LHDN did not cancel it',
  cancelled: 'Cancelled',
}

const zone = { timeZone: 'Asia/Kuala_Lumpur' } as const
export const day = (d: string) => new Date(d).toLocaleDateString('en-GB', { ...zone, day: 'numeric', month: 'short', year: 'numeric' })
export const time = (d: string) => new Date(d).toLocaleTimeString('en-GB', { ...zone, hour: '2-digit', minute: '2-digit', second: '2-digit' })
/** "1234567.80" -> "1,234,567.80", as text, so big amounts stay exact */
export const rm = (amount: string) => amount.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export const STATES: [string, string][] = [
  ['01', 'Johor'], ['02', 'Kedah'], ['03', 'Kelantan'], ['04', 'Melaka'], ['05', 'Negeri Sembilan'], ['06', 'Pahang'],
  ['07', 'Pulau Pinang'], ['08', 'Perak'], ['09', 'Perlis'], ['10', 'Selangor'], ['11', 'Terengganu'], ['12', 'Sabah'],
  ['13', 'Sarawak'], ['14', 'Kuala Lumpur'], ['15', 'Labuan'], ['16', 'Putrajaya'],
]
