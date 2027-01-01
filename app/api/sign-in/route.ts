import { createSession, passwordMatches, SESSION_COOKIE, SESSION_SECONDS } from '../../../lib/auth.ts'
import { allowedHostname, createRateLimiter, json, readText } from '../../../lib/http.ts'

export const dynamic = 'force-dynamic'

// One shared bucket, so guessing is slow no matter how many clients try.
const allow = createRateLimiter(10)

const redirect = (location: string, cookie?: string) =>
  new Response(null, {
    status: 303,
    headers: { location, 'cache-control': 'no-store', ...(cookie && { 'set-cookie': cookie }) },
  })

export async function POST(request: Request) {
  const hostname = allowedHostname(request)
  if (hostname === null) return json({ error: 'request not allowed' }, 403)
  if (!allow()) return redirect('/sign-in?error=wait')
  let password = ''
  try {
    password = new URLSearchParams(await readText(request, 2_000)).get('password') ?? ''
  } catch {
    return redirect('/sign-in?error=wrong')
  }
  if (!passwordMatches(password)) return redirect('/sign-in?error=wrong')
  const secure = ['localhost', '127.0.0.1', '[::1]'].includes(hostname) ? '' : '; Secure'
  return redirect(
    '/console',
    `${SESSION_COOKIE}=${createSession()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`,
  )
}
