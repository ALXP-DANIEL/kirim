import Link from 'next/link'
import { logout } from '@/app/actions'
import { api, type Me } from '@/lib/api'

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await api<Me>('/me')
  return (
    <>
      <header className="no-print border-b border-rule bg-paper">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2">
          <Link href="/" className="text-lg font-bold tracking-tight">Kirim</Link>
          <nav className="flex gap-1 text-sm font-medium">
            <Link className="rounded px-2 py-2 hover:text-brand" href="/">Invoices</Link>
            {me.role === 'owner' && <Link className="rounded px-2 py-2 hover:text-brand" href="/company">Company</Link>}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-soft sm:inline">{me.name}, {me.companyName}</span>
            <form action={logout}><button className="rounded px-2 py-2 font-medium hover:text-brand">Log out</button></form>
          </div>
        </div>
      </header>
      {me.demoUntil && (
        <p className="no-print border-b border-rule px-4 py-2 text-center text-sm text-soft">
          Demo with a pretend LHDN. Nothing here is a real invoice, so please type nothing private.
        </p>
      )}
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </>
  )
}
