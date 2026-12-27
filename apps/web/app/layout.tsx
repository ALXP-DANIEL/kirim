import type { Metadata } from 'next'
import { Public_Sans } from 'next/font/google'
import './globals.css'

const body = Public_Sans({ subsets: ['latin'], variable: '--font-body' })

export const metadata: Metadata = {
  title: { default: 'Kirim', template: '%s · Kirim' },
  description: 'E-invoices to LHDN, sent once and followed until they are valid.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={body.variable}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  )
}
