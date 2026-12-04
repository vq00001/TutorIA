import { useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpenCheck, Check, FileText, GraduationCap, MessageCircle, Network, Pencil, Settings, Users } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { useAppData } from '../contexts/AppDataContext'
import { CourseSettingsPanel } from '../components/courses/CourseSettingsPanel'
import { CourseInvitationPanel } from '../components/courses/CourseInvitationPanel'

const destinations = [
  { title: 'Conversaciones', description: 'Continúa aprendiendo con tu tutor personal.', label: 'Abrir chats', icon: MessageCircle, href: (id: string) => `/cursos/${id}/chat` },
  { title: 'Materiales', description: 'Consulta tus apuntes y documentos del curso.', label: 'Ver materiales', icon: FileText, href: (id: string) => `/cursos/${encodeURIComponent(id)}/materiales` },
  { title: 'Exámenes', description: 'Practica y revisa tu progreso con evaluaciones.', label: 'Ir a exámenes', icon: BookOpenCheck, href: (id: string) => `/cursos/${id}/examenes` },
  { title: 'Mapa de conceptos', description: 'Explora cómo se conectan los temas.', label: 'Explorar mapa', icon: Network, href: (id: string) => `/cursos/${id}/grafo` },
]

export function CoursePage() {
  const { courseId = '' } = useParams()
  const { status, courses, graphsByCourse, loadError } = useAppData()
  const course = courses.find((item) => item.id === courseId)
  const [settingsCourseId, setSettingsCourseId] = useState<string | null>(null)
  const [shareCourseId, setShareCourseId] = useState<string | null>(null)
  if (status === 'loading') return <div className="page-loading">Cargando curso…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar el curso. {loadError}</div>
  if (!course) return <div className="load-error">Curso no encontrado. <Link to="/">Volver a mis cursos</Link></div>

  const graph = graphsByCourse[course.id]

  return (
    <section className="course-page">
      <div className="page-breadcrumb"><Link to="/"><ArrowLeft size={14} /> Mis cursos</Link><span>/</span><span>{course.name}</span></div>

      <header className={`course-hero ${course.color}-course-hero`}>
        <div className="course-hero-top">
          <span className={`course-emblem ${course.color}-emblem`}>{course.icon}</span>
          <div className="course-hero-actions">
            {course.myRole === 'coordinator' && <button className="course-settings-button" type="button" onClick={() => setShareCourseId(course.id)}><Users size={18} /><span>Compartir</span></button>}
            {course.myRole === 'coordinator' && <button className="course-settings-button" type="button" onClick={() => setSettingsCourseId(course.id)} aria-label="Editar parámetros del curso"><Settings size={18} /><span>Configuración</span></button>}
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
      <section className="course-objective-card"><div className="objective-card-icon"><Check size={17} /></div><div><span className="eyebrow">OBJETIVOS DEL CURSO</span><p>{course.objectives || 'Aún no has definido tus objetivos. Añádelos desde la configuración para tenerlos siempre presentes.'}</p></div>{course.myRole === 'coordinator' && <button type="button" onClick={() => setSettingsCourseId(course.id)} aria-label="Editar objetivos"><Pencil size={15} /></button>}</section>
      {graph?.nodes.length ? <p className="course-graph-note">Tu mapa de conceptos ya tiene {graph.nodes.length} conceptos. <Link to={`/cursos/${course.id}/grafo`}>Explorarlo <ArrowRight size={13} /></Link></p> : null}

      {shareCourseId === course.id && course.myRole === 'coordinator' && <CourseInvitationPanel key={course.id} courseId={course.id} courseName={course.name} onClose={() => setShareCourseId(null)} />}
      {settingsCourseId === course.id && course.myRole === 'coordinator' && <CourseSettingsPanel key={course.id} course={course} onClose={() => setSettingsCourseId(null)} />}
    </section>
  )
}
