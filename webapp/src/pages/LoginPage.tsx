import { useState, type FormEvent } from 'react'
import { login, register } from '../services/authApi'

type AccessMode = 'login' | 'register'

export function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [mode, setMode] = useState<AccessMode>('login')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordAgain, setPasswordAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  function changeMode(next: AccessMode) {
    setMode(next)
    setError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)

    try {
      if (mode === 'login') {
        await login(email.trim(), password)
        onLogin()
      } else if (mode === 'register') {
        if (password !== passwordAgain) {
          setError('Las contraseñas no coinciden.')
          return
        }
        await register(displayName.trim(), email.trim(), password)
        setMode('login')
        await login(email.trim(), password)
        onLogin()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo iniciar sesión.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">t<span>·</span> tutor<span>ia</span></div>
        <h1>{mode === 'register' ? 'Crear cuenta' : 'Inicia sesión'}</h1>
        <p>{mode === 'register' ? 'Regístrate para comenzar a aprender.' : 'Accede a tu tutor de aprendizaje.'}</p>

        {mode === 'register' && <>
          <label htmlFor="register-name">Nombre</label>
          <input id="register-name" type="text" autoComplete="name" maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
        </>}

        <label htmlFor="login-email">Correo electrónico</label>
        <input
          id="login-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />

        <label htmlFor="login-password">Contraseña</label>
        <input id="login-password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required />
        {mode === 'register' && <>
          <label htmlFor="register-password-again">Repite la contraseña</label>
          <input id="register-password-again" type="password" autoComplete="new-password" minLength={8} maxLength={128} value={passwordAgain} onChange={(event) => setPasswordAgain(event.target.value)} required />
        </>}

        {error && <div className="login-error" role="alert">{error}</div>}

        <button className="login-submit" type="submit" disabled={submitting}>
          {submitting ? 'Procesando…' : mode === 'register' ? 'Crear cuenta' : 'Entrar'}
        </button>
        <button className="login-link" type="button" onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? '¿No tienes cuenta? Regístrate' : 'Volver a iniciar sesión'}
        </button>
      </form>
    </main>
  )
}
