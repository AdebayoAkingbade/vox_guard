import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { isTrustedRequest } from '../../lib/http.ts'
import { getConsoleProps } from '../../lib/voxguard/server.ts'
import { Console } from './console.tsx'

export const dynamic = 'force-dynamic'

export default async function ConsolePage() {
  // Checked before getConsoleProps, which can publish an agent with the API key.
  const incoming = await headers()
  const visit = new Request('http://internal/console', {
    headers: { host: incoming.get('host') ?? '', cookie: incoming.get('cookie') ?? '' },
  })
  if (!isTrustedRequest(visit)) redirect('/sign-in')
  return <Console {...await getConsoleProps()} />
}
