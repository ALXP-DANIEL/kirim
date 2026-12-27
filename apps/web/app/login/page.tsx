import type { Metadata } from 'next'
import { connection } from 'next/server'
import { DemoButton } from '@/components/demo-button'
import { LoginForm } from '@/components/login-form'

export const metadata: Metadata = { title: 'Log in' }

export default async function Page() {
  await connection() // read the setting when asked, not when built
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="text-3xl font-bold tracking-tight">Kirim</h1>
      <p className="mt-1 mb-6 text-soft">Your e-invoices, sent to LHDN once and followed until they are valid.</p>
      <DemoButton />
      <LoginForm demo={process.env.KIRIM_DEMO_LOGIN} />
    </main>
  )
}
