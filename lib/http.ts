// Guards shared by the route handlers. The app is meant to run on the local
// machine (`-H 127.0.0.1`); VOXGUARD_ALLOWED_HOSTS adds hosts for a deployment.

export function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  })
}

/** Rejects DNS rebinding as well as cross-origin browser requests. */
export function isTrustedRequest(request: Request): boolean {
  const host = request.headers.get('host') ?? ''
  const extra = (process.env.VOXGUARD_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)
  let hostname = ''
  try {
    hostname = new URL(`http://${host}`).hostname
  } catch {
    return false
  }
  if (!['localhost', '127.0.0.1', '[::1]', ...extra].includes(hostname)) return false
  const origin = request.headers.get('origin')
  if (origin && origin !== `http://${host}` && origin !== `https://${host}`) return false
  return request.headers.get('sec-fetch-site') !== 'cross-site'
}

export function createRateLimiter(limit: number, windowMs = 60_000) {
  let start = Date.now()
  let count = 0
  return () => {
    if (Date.now() - start >= windowMs) {
      start = Date.now()
      count = 0
    }
    return ++count <= limit
  }
}

/** Reads a JSON body, stopping as soon as it exceeds `limit` bytes. */
export async function readJson(request: Request, limit: number): Promise<any> {
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > limit) throw Object.assign(new Error('request body too large'), { statusCode: 413 })
    text += decoder.decode(chunk, { stream: true })
  }
  text += decoder.decode()
  return text ? JSON.parse(text) : {}
}
