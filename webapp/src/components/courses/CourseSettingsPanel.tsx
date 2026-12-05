import { useEffect, useState, type SubmitEvent } from 'react'
import { Lock, Trash2, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAppData } from '../../contexts/AppDataContext'
import { CoursePanelDialog } from './CoursePanelDialog'
import type { Course } from '../../types'

export function CourseSettingsPanel({ course, onClose }: { course: Course; onClose: () => void }) {
  const { getCourseMembers, updateCourse, removeCourse } = useAppData()
  const navigate = useNavigate()
  const location = useLocation()
  const [name, setName] = useState(course.name)
  const [description, setDescription] = useState(course.description ?? '')
  const [objectives, setObjectives] = useState(course.objectives ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [permissions, setPermissions] = useState<'loading' | 'ready' | 'error'>('loading')
  const canEdit = permissions === 'ready' && course.myRole === 'coordinator'

  useEffect(() => {
    let active = true
    getCourseMembers(course.id)
      .then(() => { if (active) setPermissions('ready') })
      .catch(() => { if (active) setPermissions('error') })
    return () => { active = false }
  }, [course.id, getCourseMembers])

  async function handleSave(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !canEdit) return
    if (!name.trim()) {
      setNotice('El nombre del curso es obligatorio.')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      await updateCourse(course.id, {
        name: name.trim(),
        description: description.trim(),
        objectives: objectives.trim(),
      })
      onClose()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudieron guardar los cambios.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (busy || !canEdit) return
    setBusy(true)
    setNotice('')
    try {
      await removeCourse(course.id)
      onClose()
      if (location.pathname.match(/^\/cursos\/([^/]+)/)?.[1] === course.id) {
        navigate('/', { replace: true })
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudo solicitar la eliminación del curso.')
      setBusy(false)
    }
  }

  return (
    <CoursePanelDialog titleId="course-settings-title" onClose={onClose} busy={busy}>
      <div className="course-settings-header">
        <div>
          <span className="eyebrow">PERSONALIZA TU ESPACIO</span>
          <h2 id="course-settings-title">Configuración del curso</h2>
        </div>
        <button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar configuración">
          <X size={19} />
        </button>
      </div>
      <p className="course-settings-intro">{course.name}</p>
      {!canEdit && (
        <div className="course-readonly-notice">
          <Lock size={16} />
          <div>
            <strong>Configuración de solo lectura</strong>
            <p>{permissions === 'loading'
              ? 'Comprobando permisos…'
              : permissions === 'error'
                ? 'No se pudieron comprobar los permisos. Cierra y vuelve a abrir el panel.'
                : 'Solo los coordinadores pueden modificar este curso.'}</p>
          </div>
        </div>
      )}
      <form onSubmit={handleSave}>
        <div className="course-form">
          <label className="course-field">
            <span>Nombre del curso <b>*</b></span>
            <input
              readOnly={!canEdit || busy} maxLength={100} required
              value={canEdit ? name : course.name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ej. Estructuras de Datos"
            />
          </label>
          <label className="course-field">
            <span>Descripción</span>
            <textarea
              readOnly={!canEdit || busy} rows={4}
              value={canEdit ? description : course.description ?? ''}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="¿De qué trata este curso?"
            />
          </label>
          <label className="course-field">
            <span>Objetivos y alcance</span>
            <textarea
              readOnly={!canEdit || busy} rows={5}
              value={canEdit ? objectives : course.objectives ?? ''}
              onChange={(event) => setObjectives(event.target.value)}
              placeholder="¿Qué esperas aprender?"
            />
          </label>
        </div>
        {notice && <p className="course-settings-notice" role="alert">{notice}</p>}
        <div className="course-settings-actions">
          <button type="button" className="course-cancel" disabled={busy} onClick={onClose}>
            {canEdit ? 'Cancelar' : 'Cerrar'}
          </button>
          {canEdit && <button type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Guardar cambios'}</button>}
        </div>
      </form>
      {canEdit && (
        <div className="course-delete-area">
          <div>
            <strong>Eliminar curso</strong>
            <p>Se enviará una solicitud para eliminar este curso y sus datos.</p>
          </div>
          {confirmDelete ? (
            <div className="course-delete-confirm">
              <button type="button" className="course-cancel" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancelar</button>
              <button type="button" className="course-delete-button" disabled={busy} onClick={() => void handleDelete()}>
                <Trash2 size={14} /> Confirmar eliminación
              </button>
            </div>
          ) : (
            <button type="button" className="course-delete-button" disabled={busy} onClick={() => setConfirmDelete(true)}>
              <Trash2 size={14} /> Eliminar curso
            </button>
          )}
        </div>
      )}
    </CoursePanelDialog>
  )
}
