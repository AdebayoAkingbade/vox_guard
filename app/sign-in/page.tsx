import { isPasswordUsable, MIN_PASSWORD_CHARS } from '../../lib/auth.ts'

export const dynamic = 'force-dynamic'

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  return (
    <main className="check">
      <h1>Sign in to the voice console</h1>
      {!isPasswordUsable() && (
        <p className="error-text" role="alert">
          Sign-in is not set up. Set VOXGUARD_PASSWORD to at least {MIN_PASSWORD_CHARS} characters and restart.
        </p>
      )}
      {error === 'wrong' && <p className="error-text" role="alert">That password is not right.</p>}
      {error === 'wait' && <p className="error-text" role="alert">Too many attempts. Try again in a minute.</p>}
      <form method="post" action="/api/sign-in" className="check">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button>Sign in</button>
      </form>
    </main>
  )
}
