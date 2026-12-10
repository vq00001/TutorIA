import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, LoaderCircle, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'

type ToastKind = 'error' | 'progress' | 'success'

interface ToastItem {
  id: number
  kind: ToastKind
  message: string
  details?: string
  actionLabel?: string
  onAction?: () => void
}

interface ToastContextValue {
  showError: (message: string) => void
  showSuccess: (message: string) => void
  showProgress: (message: string, returnTo?: string) => number
  showAction: (message: string, actionLabel: string, onAction: () => void) => void
  updateProgress: (id: number, message: string, details?: string) => void
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const currentLocation = useRef(location)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextId = useRef(0)
  const timers = useRef(new Map<number, number>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer) window.clearTimeout(timer)
    timers.current.delete(id)
    setToasts((items) => items.filter((item) => item.id !== id))
  }, [])

  const add = useCallback((kind: ToastKind, message: string) => {
    const id = ++nextId.current
    setToasts((items) => [...items, { id, kind, message }])
    return id
  }, [])

  useEffect(() => {
    currentLocation.current = location
  }, [location])

  const transient = useCallback((kind: 'error' | 'success', message: string) => {
    const id = add(kind, message)
    timers.current.set(id, window.setTimeout(() => dismiss(id), 8000))
  }, [add, dismiss])

  useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
  }, [])

  const showError = useCallback((message: string) => add('error', message), [add])
  const showSuccess = useCallback((message: string) => transient('success', message), [transient])
  const showProgress = useCallback((message: string, returnTo?: string) => {
    const origin = currentLocation.current
    const id = add('progress', message)
    setToasts((items) => items.map((item) => item.id === id ? {
      ...item,
      actionLabel: 'Volver a la solicitud',
      onAction: () => navigate(returnTo ?? `${origin.pathname}${origin.search}${origin.hash}`),
    } : item))
    return id
  }, [add, navigate])
  const showAction = useCallback((message: string, actionLabel: string, onAction: () => void) => {
    const id = add('success', message)
    setToasts((items) => items.map((item) => item.id === id ? { ...item, actionLabel, onAction } : item))
    timers.current.set(id, window.setTimeout(() => dismiss(id), 15000))
  }, [add, dismiss])
  const updateProgress = useCallback((id: number, message: string, details?: string) => setToasts((items) => items.map((item) =>
      item.id === id ? { ...item, message, details } : item,
    )), [])
  const value = useMemo((): ToastContextValue => ({
    showError,
    showSuccess,
    showProgress,
    showAction,
    updateProgress,
    dismiss,
  }), [dismiss, showAction, showError, showProgress, showSuccess, updateProgress])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" aria-label="Avisos" aria-live="polite">
        {toasts.map((toast) => (
          <div className={`app-toast app-toast-${toast.kind}`} key={toast.id} role={toast.kind === 'error' ? 'alert' : 'status'}>
            <span className="app-toast-icon" aria-hidden="true">
              {toast.kind === 'error' ? <AlertCircle size={18} /> : toast.kind === 'success' ? <CheckCircle2 size={18} /> : <LoaderCircle className="toast-spinner" size={18} />}
            </span>
            <span className="app-toast-copy">
              <strong>{toast.message}</strong>
              {toast.details && <small>{toast.details}</small>}
              {toast.actionLabel && <button className="app-toast-action" type="button" onClick={() => { dismiss(toast.id); toast.onAction?.() }}>{toast.actionLabel}</button>}
            </span>
            <button type="button" onClick={() => dismiss(toast.id)} aria-label="Ocultar aviso">
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast debe usarse dentro de ToastProvider.')
  return context
}
