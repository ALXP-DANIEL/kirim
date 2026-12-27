import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { RemoveButton } from '@/components/buttons'
import { KeyForm, StaffForm } from '@/components/company-forms'
import { api, type Me } from '@/lib/api'
import { day } from '@/lib/words'

export const metadata: Metadata = { title: 'Company' }

export default async function Page() {
  if ((await api<Me>('/me')).role !== 'owner') redirect('/')
  const [team, keys] = await Promise.all([
    api<{ id: string; name: string; email: string; role: string }[]>('/company/team'),
    api<{ id: string; label: string; createdAt: string }[]>('/company/keys'),
  ])
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-bold tracking-tight">Company</h1>
      <section className="sheet p-4 sm:p-5">
        <h2 className="font-semibold">Team</h2>
        <p className="text-sm text-soft">Staff can make and see invoices. Only you can change things on this page.</p>
        <ul className="my-4 divide-y divide-rule border-y border-rule">
          {team.map((p) => (
            <li key={p.id} className="flex min-h-14 flex-wrap items-center justify-between gap-2 py-2">
              <span><span className="font-medium">{p.name}</span> <span className="block text-sm text-soft">{p.email}</span></span>
              {p.role === 'owner' ? <span className="px-4 text-sm text-soft">Owner</span> : <RemoveButton kind="team" id={p.id} name={p.name} />}
            </li>
          ))}
        </ul>
        <StaffForm />
      </section>
      <section className="sheet p-4 sm:p-5">
        <h2 className="font-semibold">API keys</h2>
        <p className="text-sm text-soft">For a till or another program that makes invoices by itself.</p>
        <ul className="my-4 divide-y divide-rule border-y border-rule empty:hidden">
          {keys.map((k) => (
            <li key={k.id} className="flex min-h-14 flex-wrap items-center justify-between gap-2 py-2">
              <span><span className="font-medium">{k.label}</span> <span className="block text-sm text-soft">Made {day(k.createdAt)}</span></span>
              <RemoveButton kind="keys" id={k.id} name={k.label} />
            </li>
          ))}
        </ul>
        <KeyForm />
      </section>
    </div>
  )
}
