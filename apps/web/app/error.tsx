'use client'

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-sm px-4 py-24 text-center">
      <h1 className="text-2xl font-bold">Kirim is not answering</h1>
      <p className="mt-2 text-soft">Your invoices are safe. Sending goes on as soon as it is back.</p>
      <button type="button" onClick={reset} className="btn-main mt-6">Try again</button>
    </main>
  )
}
