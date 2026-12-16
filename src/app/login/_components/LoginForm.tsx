'use client'
// src/app/login/_components/LoginForm.tsx
import { useActionState, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { AlertCircle, Eye, EyeOff } from 'lucide-react'
import { loginAction, type LoginActionState } from '../actions'

const ERROR_MESSAGES: Record<string, string> = {
  credenciales_invalidas: 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.',
  usuario_inactivo: 'Tu cuenta está inactiva. Contacta al administrador.',
  auth_error: 'Ocurrió un error de autenticación. Intenta de nuevo.',
  sin_permiso: 'No tienes permiso para acceder a esa sección.',
}

const INITIAL_STATE: LoginActionState = {
  error: null,
  message: null,
}

export default function LoginForm({ isExterno = false }: { isExterno?: boolean }) {
  const searchParams = useSearchParams()
  const urlErrorKey = searchParams.get('error')
  const urlErrorMsg = urlErrorKey ? (ERROR_MESSAGES[urlErrorKey] ?? 'Ocurrió un error.') : null

  const [state, formAction, pending] = useActionState(loginAction, INITIAL_STATE)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [dismissedAttemptId, setDismissedAttemptId] = useState<number | null>(null)
  const [dismissedUrlError, setDismissedUrlError] = useState(false)

  const activeActionMsg =
    state.message && state.attemptId !== dismissedAttemptId ? state.message : null
  const activeUrlMsg = !dismissedUrlError ? urlErrorMsg : null
  const errorMsg = activeActionMsg ?? activeUrlMsg

  function clearVisibleError() {
    if (state.attemptId) setDismissedAttemptId(state.attemptId)
    if (urlErrorMsg) setDismissedUrlError(true)
  }

  return (
    <form action={formAction} className="space-y-4">
      {errorMsg && (
        <div
          role="alert"
          aria-live="polite"
          className="bg-red-500/10 border border-red-500/35 rounded-xl px-4 py-3 text-red-300 text-sm flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div>
        <label htmlFor="email" className="block text-sm font-medium text-slate-300 mb-1.5">
          Correo electrónico
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            clearVisibleError()
          }}
          placeholder={isExterno ? 'laboratorio@aliado.com' : 'admin@clinica.com'}
          className="w-full px-4 py-3 bg-slate-800/60 border border-slate-700/60 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/50 focus:border-sky-500/50 transition-all"
        />
      </div>

      <div>
        <label htmlFor="password" className="block text-sm font-medium text-slate-300 mb-1.5">
          Contraseña
        </label>
        <div className="relative">
          <input
            id="password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              clearVisibleError()
            }}
            placeholder="••••••••"
            className="w-full px-4 py-3 pr-11 bg-slate-800/60 border border-slate-700/60 rounded-xl text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/50 focus:border-sky-500/50 transition-all"
          />
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowPassword((prev) => !prev)}
            title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition-colors"
          >
            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <button
        id="btn-login"
        type="submit"
        disabled={pending}
        className="w-full bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-200 shadow-lg shadow-sky-500/20 hover:shadow-sky-500/30 disabled:opacity-60 disabled:cursor-not-allowed mt-2"
      >
        {pending ? (
          <span className="flex items-center justify-center gap-2">
            <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
            </svg>
            Iniciando sesión...
          </span>
        ) : (
          'Iniciar Sesión'
        )}
      </button>
    </form>
  )
}
