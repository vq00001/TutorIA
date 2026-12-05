import { useEffect, useState } from 'react'
import { Mail, RefreshCw } from 'lucide-react'
import { useAppData } from '../../contexts/AppDataContext'
import type { CourseInvitation, InvitationDecision } from '../../types'

export function InvitationsCard() {
  const { getInvitations, respondToInvitation, loadJoinedCourse } = useAppData()
  const [invitations, setInvitations] = useState<CourseInvitation[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingCourse, setPendingCourse] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    getInvitations().then((items) => {
      if (active) setInvitations(items)
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las invitaciones.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [getInvitations, revision])

  async function finishJoining(courseId: string) {
    try {
      await loadJoinedCourse(courseId)
      setPendingCourse(null)
      setNotice('Curso añadido a Mis cursos.')
    } catch {
      setPendingCourse(courseId)
      setError('La invitación fue aceptada, pero no se pudo cargar el curso. Reintenta la carga.')
    }
  }

  async function respond(invitation: CourseInvitation, decision: InvitationDecision) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await respondToInvitation(invitation.id, decision)
      setInvitations((items) => items.filter((item) => item.id !== invitation.id))
      if (result.status === 'accepted') {
        await finishJoining(result.courseId)
      } else {
        setNotice('Invitación rechazada.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo responder a la invitación.')
    } finally {
      setBusy(false)
    }
  }

  async function retryJoining() {
    if (!pendingCourse || busy) return
    setBusy(true)
    setError('')
    await finishJoining(pendingCourse)
    setBusy(false)
  }

  return (
    <section className="continue-card invitations-card" aria-labelledby="invitations-title">
      <div className="invitations-heading">
        <h2 id="invitations-title"><Mail size={17} /> Invitaciones{invitations.length > 0 ? ` (${invitations.length})` : ''}</h2>
        <button type="button" className="icon-button" title="Actualizar invitaciones" aria-label="Actualizar invitaciones" disabled={busy || loading || Boolean(pendingCourse)} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} /></button>
      </div>
      {loading ? <p role="status">Cargando invitaciones…</p> : (
        <>
          {!invitations.length && !error && <p>No tienes invitaciones pendientes.</p>}
          {invitations.map((invitation) => (
            <div key={invitation.id} className="invitation-item">
              <strong>{invitation.courseName}</strong>
              <p>Vence el {new Date(invitation.expiresAt).toLocaleDateString('es-CL')}</p>
              <div className="invitation-actions">
                <button type="button" className="course-settings-button" disabled={busy || Boolean(pendingCourse)} onClick={() => void respond(invitation, 'reject')}>Rechazar</button>
                <button type="button" className="primary-button" disabled={busy || Boolean(pendingCourse)} onClick={() => void respond(invitation, 'accept')}>Aceptar</button>
              </div>
            </div>
          ))}
        </>
      )}
      {notice && <p className="invitation-notice" role="status">{notice}</p>}
      {error && <p className="course-settings-notice" role="alert">{error}</p>}
      {pendingCourse && <button type="button" className="primary-button" disabled={busy} onClick={() => void retryJoining()}>Reintentar carga</button>}
    </section>
  )
}
