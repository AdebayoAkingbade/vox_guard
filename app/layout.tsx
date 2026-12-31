import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import './globals.css'

export const metadata: Metadata = {
  title: 'VoxGuard',
  description: 'Check a suspicious message before you act on it.',
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1 }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">Scam check</Link>
          <a href="/console">Voice console</a>
        </nav>
        {children}
      </body>
    </html>
  )
}
