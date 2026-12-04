import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { X } from 'lucide-react'
import { useAppData } from '../../contexts/AppDataContext'

export function CourseInvitationPanel({ courseId, courseName, onClose }: {
  courseId: string
  courseName: string
  onClose: () => void
}) {
  const { inviteCourseMember } = useAppData()
  const dialog = useRef<HTMLDialogElement>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await inviteCourseMember(courseId, email)
      setEmail('')
      setNotice('Solicitud registrada. Si el correo corresponde a una cuenta elegible, recibirá una invitación en TutorIA.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo solicitar la invitación.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="course-settings-panel invitation-dialog" aria-labelledby="share-course-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
      <div className="course-settings-header">
        <div><span className="eyebrow">COLABORACIÓN</span><h2 id="share-course-title">Compartir curso</h2></div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar"><X size={19} /></button>
      </div>
      <p className="course-settings-intro">Invita a alguien a {courseName}. Podrá consultar y aportar documentos, pero no acceder a tus conversaciones.</p>
      <p className="course-settings-intro">Ten en cuenta que los archivos adjuntados al chat también se guardan como materiales del curso y estarán disponibles para sus miembros.</p>
      <form onSubmit={submit}>
        <label className="course-field">
          <span>Correo electrónico</span>
          <input type="email" autoFocus required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="correo@ejemplo.cl" disabled={busy} />
        </label>
        <p className="course-settings-intro">La cuenta debe existir en TutorIA. La invitación se recibe en el inicio y vence en siete días.</p>
        {notice && <p className="invitation-notice" role="status">{notice}</p>}
        {error && <p className="course-settings-notice" role="alert">{error}</p>}
        <div className="course-settings-actions">
          <button type="button" className="course-cancel" onClick={onClose}>Cerrar</button>
          <button type="submit" disabled={busy || !email.trim()}>{busy ? 'Enviando…' : 'Invitar'}</button>
        </div>
      </form>
    </dialog>
  )
}
