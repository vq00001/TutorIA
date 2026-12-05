import { useEffect, useState, type SubmitEvent } from 'react'
import { LogOut, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAppData } from '../../contexts/AppDataContext'
import type { Course, CourseMember, CourseMemberUpdate } from '../../types'
import { CoursePanelDialog } from './CoursePanelDialog'
import { CourseMemberList } from './CourseMemberList'

export function CourseInvitationPanel({ course, onClose }: {
  course: Course
  onClose: () => void
}) {
  const { profile, inviteCourseMember, getCourseMembers, updateCourseMember, leaveCourse } = useAppData()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [membersReady, setMembersReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const canManage = course.myRole === 'coordinator'
  const members = course.members ?? []
  const lastCoordinator = canManage && membersReady &&
    members.filter((member) => member.role === 'coordinator').length <= 1

  useEffect(() => {
    let active = true
    setLoading(true)
    setMembersReady(false)
    getCourseMembers(course.id).then(() => {
      if (active) setMembersReady(true)
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'No se pudieron cargar los miembros.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [course.id, getCourseMembers, revision])

  function refreshMembers() {
    setError('')
    setLoading(true)
    setMembersReady(false)
    setRevision((current) => current + 1)
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !canManage) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await inviteCourseMember(course.id, email)
      setEmail('')
      setNotice('Solicitud registrada. Si el correo corresponde a una cuenta elegible, recibirá una invitación en TutorIA.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo solicitar la invitación.')
    } finally {
      setBusy(false)
    }
  }

  async function changeMember(member: CourseMember, update: CourseMemberUpdate) {
    if (busy || loading || !membersReady || !canManage || member.userId === profile?.id) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await updateCourseMember(course.id, member.userId, update)
      setNotice(update.status === 'removed' ? 'Miembro expulsado.' : 'Rol actualizado.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo modificar el miembro.')
    } finally {
      setLoading(true)
      setMembersReady(false)
      setRevision((current) => current + 1)
      setBusy(false)
    }
  }

  async function leave() {
    if (busy || lastCoordinator) return
    setBusy(true)
    setError('')
    try {
      await leaveCourse(course.id)
      onClose()
      if (location.pathname.match(/^\/cursos\/([^/]+)/)?.[1] === course.id) {
        navigate('/', { replace: true })
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo abandonar el curso.')
      setBusy(false)
    }
  }

  return (
    <CoursePanelDialog titleId="share-course-title" onClose={onClose} busy={busy}>
      <div className="course-settings-header">
        <div>
          <span className="eyebrow">COLABORACIÓN</span>
          <h2 id="share-course-title">Compartir curso</h2>
        </div>
        <button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">
          <X size={19} />
        </button>
      </div>
      <p className="course-settings-intro">
        Los miembros de {course.name} pueden consultar y aportar documentos, pero sus conversaciones son privadas.
        Los archivos adjuntados al chat también se guardan como materiales compartidos.
      </p>
      {canManage && (
        <form onSubmit={submit}>
          <label className="course-field">
            <span>Correo electrónico</span>
            <input
              type="email" autoFocus required maxLength={254} value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="correo@ejemplo.cl" disabled={busy}
            />
          </label>
          <p className="course-settings-intro">La cuenta debe existir en TutorIA. La invitación vence en siete días.</p>
          <div className="course-settings-actions">
            <button type="submit" disabled={busy || !email.trim()}>{busy ? 'Procesando…' : 'Invitar'}</button>
          </div>
        </form>
      )}
      <CourseMemberList
        members={members}
        currentUserId={profile?.id}
        canManage={canManage && membersReady}
        busy={busy}
        loading={loading}
        onRefresh={refreshMembers}
        onUpdate={(member, update) => void changeMember(member, update)}
      />
      {notice && <p className="invitation-notice" role="status">{notice}</p>}
      {error && <p className="course-settings-notice" role="alert">{error}</p>}
      <div className="course-delete-area">
        <div>
          <strong>Abandonar curso</strong>
          <p>{lastCoordinator
            ? 'Debes asignar a otro coordinador antes de abandonar el curso.'
            : 'Perderás el acceso a los materiales compartidos.'}</p>
        </div>
        {confirmLeave ? (
          <div className="course-delete-confirm">
            <button type="button" className="course-cancel" disabled={busy} onClick={() => setConfirmLeave(false)}>Cancelar</button>
            <button type="button" className="course-delete-button" disabled={busy || lastCoordinator} onClick={() => void leave()}>Confirmar salida</button>
          </div>
        ) : (
          <button type="button" className="course-delete-button" disabled={busy || lastCoordinator || loading} onClick={() => setConfirmLeave(true)}>
            <LogOut size={14} /> Abandonar
          </button>
        )}
      </div>
    </CoursePanelDialog>
  )
}
