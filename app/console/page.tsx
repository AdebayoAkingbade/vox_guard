import { getConsoleProps } from '../../lib/voxguard/server.ts'
import { Console } from './console.tsx'

export const dynamic = 'force-dynamic'

export default async function ConsolePage() {
  return <Console {...await getConsoleProps()} />
}
