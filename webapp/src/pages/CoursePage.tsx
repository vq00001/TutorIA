import { useEffect, useState, type SubmitEvent } from 'react'
import { ArrowLeft, ArrowRight, BookOpenCheck, Check, FileText, GraduationCap, MessageCircle, Network, Pencil, Settings, Trash2, Users, X } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAppData } from '../contexts/AppDataContext'
import type { NewCourse } from '../types'
import { CourseInvitationPanel } from '../components/courses/CourseInvitationPanel'

const destinations = [
  { title: 'Conversaciones', description: 'Continúa aprendiendo con tu tutor personal.', label: 'Abrir chats', icon: MessageCircle, href: (id: string) => `/cursos/${id}/chat` },
  { title: 'Materiales', description: 'Consulta tus apuntes y documentos del curso.', label: 'Ver materiales', icon: FileText, href: (id: string) => `/cursos/${encodeURIComponent(id)}/materiales` },
  { title: 'Exámenes', description: 'Practica y revisa tu progreso con evaluaciones.', label: 'Ir a exámenes', icon: BookOpenCheck, href: (id: string) => `/cursos/${id}/examenes` },
  { title: 'Mapa de conceptos', description: 'Explora cómo se conectan los temas.', label: 'Explorar mapa', icon: Network, href: (id: string) => `/cursos/${id}/grafo` },
]

export function CoursePage() {
  const { courseId = '' } = useParams()
  const navigate = useNavigate()
  const { status, courses, graphsByCourse, loadError, updateCourse, removeCourse } = useAppData()
  const course = courses.find((item) => item.id === courseId)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [shareCourseId, setShareCourseId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [objectives, setObjectives] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!course) return
    setName(course.name)
    setDescription(course.description ?? '')
    setObjectives(course.objectives ?? '')
  }, [course])

  if (status === 'loading') return <div className="page-loading">Cargando curso…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar el curso. {loadError}</div>
  if (!course) return <div className="load-error">Curso no encontrado. <Link to="/">Volver a mis cursos</Link></div>

  const graph = graphsByCourse[course.id]

  async function handleSave(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name.trim()) { setNotice('El nombre del curso es obligatorio.'); return }
    setBusy(true)
    setNotice('')
    try {
      await updateCourse(courseId, { name: name.trim(), description: description.trim(), objectives: objectives.trim() })
      setSettingsOpen(false)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudieron guardar los cambios.')
    } finally { setBusy(false) }
  }

  async function handleDelete() {
    setBusy(true)
    setNotice('')
    try {
      await removeCourse(courseId)
      navigate('/', { replace: true })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudo solicitar la eliminación del curso.')
      setBusy(false)
    }
  }

  return (
    <section className="course-page">
      <div className="page-breadcrumb"><Link to="/"><ArrowLeft size={14} /> Mis cursos</Link><span>/</span><span>{course.name}</span></div>

      <header className={`course-hero ${course.color}-course-hero`}>
        <div className="course-hero-top">
          <span className={`course-emblem ${course.color}-emblem`}>{course.icon}</span>
          <div className="course-hero-actions">
            {course.myRole === 'coordinator' && <button className="course-settings-button" type="button" onClick={() => setShareCourseId(course.id)}><Users size={18} /><span>Compartir</span></button>}
            <button className="course-settings-button" type="button" onClick={() => { setNotice(''); setSettingsOpen(true) }} aria-label="Editar parámetros del curso"><Settings size={18} /><span>Configuración</span></button>
          </div>
        </div>
        <span className="eyebrow">TU ESPACIO DE APRENDIZAJE</span>
        <h1>{course.name}</h1>
        <p className="course-hero-description">{course.description || 'Un espacio para organizar tus materiales y avanzar en tus objetivos de aprendizaje.'}</p>
        <div className="course-hero-meta"><span><GraduationCap size={15} /> {course.subject || 'Curso personal'}</span><span><BookOpenCheck size={15} /> {course.progress}% completado</span></div>
        <div className="course-progress-track"><span style={{ width: `${Math.max(0, Math.min(100, course.progress))}%` }} /></div>
      </header>

      <div className="course-content-heading"><div><span className="eyebrow">SIGUE APRENDIENDO</span><h2>Tu curso, a tu manera</h2><p>Encuentra aquí todo lo que necesitas para avanzar.</p></div></div>
      <div className="course-destination-grid">
        {destinations.map(({ title, description: detail, label, icon: Icon, href }) => (
          <Link className="course-destination-card" to={href(course.id)} key={title}>
            <span className="course-destination-icon"><Icon size={19} /></span><h3>{title}</h3><p>{detail}</p><span className="course-destination-link">{label}<ArrowRight size={14} /></span>
          </Link>
        ))}
      </div>
      <section className="course-objective-card"><div className="objective-card-icon"><Check size={17} /></div><div><span className="eyebrow">OBJETIVOS DEL CURSO</span><p>{course.objectives || 'Aún no has definido tus objetivos. Añádelos desde la configuración para tenerlos siempre presentes.'}</p></div><button type="button" onClick={() => setSettingsOpen(true)} aria-label="Editar objetivos"><Pencil size={15} /></button></section>
      {graph?.nodes.length ? <p className="course-graph-note">Tu mapa de conceptos ya tiene {graph.nodes.length} conceptos. <Link to={`/cursos/${course.id}/grafo`}>Explorarlo <ArrowRight size={13} /></Link></p> : null}

      {shareCourseId === course.id && course.myRole === 'coordinator' && <CourseInvitationPanel key={course.id} courseId={course.id} courseName={course.name} onClose={() => setShareCourseId(null)} />}
      {settingsOpen && <div className="course-panel-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false) }}>
        <aside className="course-settings-panel" role="dialog" aria-modal="true" aria-labelledby="course-settings-title">
          <div className="course-settings-header"><div><span className="eyebrow">PERSONALIZA TU ESPACIO</span><h2 id="course-settings-title">Configuración del curso</h2></div><button type="button" className="icon-button" onClick={() => setSettingsOpen(false)} aria-label="Cerrar configuración"><X size={19} /></button></div>
          <p className="course-settings-intro">Actualiza la información que define este curso.</p>
          <form onSubmit={handleSave}>
            <div className="course-form">
              <label className="course-field"><span>Nombre del curso <b>*</b></span><input autoFocus maxLength={100} required value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Estructuras de Datos" /></label>
              <label className="course-field"><span>Descripción</span><textarea rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="¿De qué trata este curso?" /></label>
              <label className="course-field"><span>Objetivos y alcance</span><textarea rows={5} value={objectives} onChange={(event) => setObjectives(event.target.value)} placeholder="¿Qué esperas aprender?" /></label>
            </div>
            {notice && <p className="course-settings-notice" role="alert">{notice}</p>}
            <div className="course-settings-actions"><button type="button" className="course-cancel" onClick={() => setSettingsOpen(false)}>Cancelar</button><button type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Guardar cambios'}</button></div>
          </form>
          {course.myRole === 'coordinator' && <div className="course-delete-area"><div><strong>Eliminar curso</strong><p>Se enviará una solicitud para eliminar este curso y sus datos.</p></div>{confirmDelete ? <div className="course-delete-confirm"><button type="button" className="course-cancel" onClick={() => setConfirmDelete(false)}>Cancelar</button><button type="button" className="course-delete-button" disabled={busy} onClick={() => void handleDelete()}><Trash2 size={14} /> Confirmar eliminación</button></div> : <button type="button" className="course-delete-button" onClick={() => setConfirmDelete(true)}><Trash2 size={14} /> Eliminar curso</button>}</div>}
        </aside>
      </div>}
    </section>
  )
}
