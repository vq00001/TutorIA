import { useState } from 'react'
import { MoreHorizontal, RefreshCw, ShieldCheck, UserMinus } from 'lucide-react'
import type { CourseMember, CourseMemberUpdate } from '../../types'

interface Props {
  members: CourseMember[]
  currentUserId?: string
  canManage: boolean
  busy: boolean
  loading: boolean
  onRefresh: () => void
  onUpdate: (member: CourseMember, update: CourseMemberUpdate) => void
}

function roleLabel(role: CourseMember['role']) {
  return role === 'coordinator' ? 'Coordinador' : 'Alumno'
}

export function CourseMemberList({
  members, currentUserId, canManage, busy, loading, onRefresh, onUpdate,
}: Props) {
  const [openMemberId, setOpenMemberId] = useState<string | null>(null)
  const [confirmRemoval, setConfirmRemoval] = useState<string | null>(null)

  function changeRole(member: CourseMember) {
    setOpenMemberId(null)
    onUpdate(member, {
      role: member.role === 'coordinator' ? 'student' : 'coordinator',
      status: 'active',
      rowVersion: member.rowVersion,
    })
  }

  function remove(member: CourseMember) {
    setConfirmRemoval(null)
    setOpenMemberId(null)
    onUpdate(member, {
      role: member.role,
      status: 'removed',
      rowVersion: member.rowVersion,
    })
  }

  return (
    <section className="course-members" aria-labelledby="course-members-title">
      <div className="course-members-header">
        <h3 id="course-members-title">Miembros del curso ({members.length})</h3>
        <button
          type="button" className="icon-button" aria-label="Actualizar miembros"
          disabled={busy || loading} onClick={onRefresh}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {loading && <p role="status">Cargando miembros…</p>}
      {!loading && members.length === 0 && <p>No hay miembros disponibles.</p>}
      {members.map((member) => {
        const isSelf = member.userId === currentUserId
        const canEdit = canManage && !isSelf && Boolean(currentUserId)
        return (
          <div className="course-member" key={member.userId}>
            <div className="course-member-row">
              <span className="course-member-avatar">{member.displayName.slice(0, 1).toUpperCase()}</span>
              <div className="course-member-info">
                <strong>{member.displayName}{isSelf ? ' (tú)' : ''}</strong>
                <small>{roleLabel(member.role)}</small>
              </div>
              {canEdit && (
                <button
                  type="button" className="icon-button"
                  aria-label={`Opciones de ${member.displayName}`}
                  aria-expanded={openMemberId === member.userId}
                  disabled={busy || loading}
                  onClick={() => {
                    setConfirmRemoval(null)
                    setOpenMemberId(openMemberId === member.userId ? null : member.userId)
                  }}
                >
                  <MoreHorizontal size={18} />
                </button>
              )}
            </div>
            {canEdit && openMemberId === member.userId && (
              <div className="course-member-actions">
                {confirmRemoval === member.userId ? (
                  <>
                    <p>¿Expulsar a {member.displayName} del curso?</p>
                    <button type="button" disabled={busy || loading} onClick={() => setConfirmRemoval(null)}>Cancelar</button>
                    <button type="button" className="course-member-danger" disabled={busy || loading} onClick={() => remove(member)}>Confirmar expulsión</button>
                  </>
                ) : (
                  <>
                    <button type="button" disabled={busy || loading} onClick={() => changeRole(member)}>
                      <ShieldCheck size={15} /> Hacer {member.role === 'coordinator' ? 'alumno' : 'coordinador'}
                    </button>
                    <button type="button" className="course-member-danger" disabled={busy || loading} onClick={() => setConfirmRemoval(member.userId)}>
                      <UserMinus size={15} /> Expulsar miembro
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
