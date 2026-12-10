import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'

import { useAppData } from '../../contexts/AppDataContext'

import { compatible_file_formats, isSupportedFile } from '../../types'

export function ChatComposer({ courseId, conversationId, lessonContext, disabled = false }: { courseId: string; conversationId?: string; lessonContext?: string; disabled?: boolean }) {
  const [value, setValue] = useState('')
  const [attached, setAttached] = useState<File[]>([])
  const [error, setError] = useState('')
  const [isSending, setIsSending] = useState(false)

  const input = useRef<HTMLInputElement>(null)
  const sending = useRef(false)

  const { sendPrompt } = useAppData()

  async function submit(event: FormEvent) {
    event.preventDefault()

    if (!value.trim() || sending.current) return

    sending.current = true
    setIsSending(true)
    try {
      await sendPrompt(courseId, value.trim(), attached, conversationId, lessonContext)
      setValue('')
      setAttached([])
      setError('')
    } finally {
      sending.current = false
      setIsSending(false)
    }
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  function attach(files: FileList | null) {
    const selected = Array.from(files ?? [])
    const accepted = selected.filter(isSupportedFile)
    setError(
      selected.length !== accepted.length
        ? `Formatos admitidos: ${compatible_file_formats}.`
        : '',
    )

    if (accepted.length) {
      setAttached((current) => [...current, ...accepted])
    }
  }

  return (
    <form className="composer" onSubmit={submit}>
      {error && <p className="upload-notice" role="alert">{error}</p>}
      {attached.length > 0 && (
        <div className="attachment-chips">
          {attached.map((file, index) => (
            <span key={`${file.name}-${index}`}>
              ▤ {file.name}
              <button
                type="button" disabled={isSending}
                aria-label={`Quitar adjunto ${file.name}`}
                onClick={() => setAttached((current) => current.filter((_, i) => i !== index))}
              >×</button>
            </span>
          ))}
        </div>
      )}

      {attached.length > 0 && (
        <p className="shared-material-hint" role="status">
          Al enviar tu mensaje, estos archivos se añadirán a los materiales compartidos del curso.
          Todos sus miembros podrán consultarlos.
        </p>
      )}
      <textarea
        value={value}
        disabled={isSending || disabled}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={keyDown}
        placeholder="Pregúntale algo a tu tutor…"
        rows={3}
        aria-label="Escribe tu pregunta"
      />

      <div className="composer-toolbar">
        <div>
          <input
            ref={input}
            className="visually-hidden"
            type="file"
            accept={compatible_file_formats}
            multiple
            disabled={isSending || disabled}
            onChange={(event) => {
              void attach(event.target.files)
              event.currentTarget.value = ''
            }}
          />

          <button
            type="button"
            className="tool-button"
            disabled={isSending || disabled}
            onClick={() => input.current?.click()}
          >
            ＋ Adjuntar al curso
          </button>

        </div>

        <button
          className="send-button"
          type="submit"
          disabled={!value.trim() || isSending || disabled}
        >
          {isSending ? 'Enviando…' : 'Enviar ↑'}
        </button>
      </div>
    </form>
  )
}
