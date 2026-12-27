import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="mx-auto max-w-sm px-4 py-24 text-center">
      <h1 className="text-2xl font-bold">Not here</h1>
      <p className="mt-2 text-soft">This page or invoice does not exist, or it is not yours.</p>
      <Link href="/" className="btn-main mt-6">Go to the invoices</Link>
    </main>
  )
}
