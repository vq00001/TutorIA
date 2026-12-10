import { useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpenCheck, Check, FileText, GraduationCap, MessageCircle, Pencil, Plus, Settings, TrendingUp, Users } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAppData } from '../contexts/AppDataContext'
import { CourseSettingsPanel } from '../components/courses/CourseSettingsPanel'
import { CourseInvitationPanel } from '../components/courses/CourseInvitationPanel'
import { getStudyConversationIds } from '../services/studyConversations'
import { ExamIcon } from '../styles/icons'
import { CourseBreadcrumb } from '../components/ui/CourseBreadcrumb'

const destinations = [
  { title: 'Conversaciones', description: 'Continúa aprendiendo con tu tutor personal.', label: 'Abrir chats', icon: MessageCircle, href: (id: string, lastConversationId?: string) => `/cursos/${id}/chat${lastConversationId ? `?conversation=${encodeURIComponent(lastConversationId)}` : ''}` },
  { title: 'Materiales', description: 'Consulta tus apuntes y documentos del curso.', label: 'Ver materiales', icon: FileText, href: (id: string, _lastConversationId?: string) => `/cursos/${encodeURIComponent(id)}/materiales` },
  { title: 'Exámenes', description: 'Practica con evaluaciones generadas desde tus materiales.', label: 'Ir a exámenes', icon: ExamIcon, href: (id: string, _lastConversationId?: string) => `/cursos/${id}/examenes` },
  { title: 'Progreso', description: 'Revisa qué conceptos dominas y cuáles reforzar.', label: 'Ver progreso', icon: TrendingUp, href: (id: string, _lastConversationId?: string) => `/cursos/${id}/progreso` },
  { title: 'Plan de estudio', description: 'Sigue tu ruta de clases y revisa tu progreso.', label: 'Continuar clase', icon: GraduationCap, href: (id: string, _lastConversationId?: string) => `/cursos/${id}/roadmap` },
]

export function CoursePage() {
  const { courseId = '' } = useParams()
  const navigate = useNavigate()
  const { status, courses, graphsByCourse, conversationsByCourse, loadError, createConversation } = useAppData()
  const course = courses.find((item) => item.id === courseId)
  const [settingsCourseId, setSettingsCourseId] = useState<string | null>(null)
  const [shareCourseId, setShareCourseId] = useState<string | null>(null)
  const [chatError, setChatError] = useState('')
  const [creatingChat, setCreatingChat] = useState(false)
  if (status === 'loading') return <div className="page-loading">Cargando curso…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar el curso. {loadError}</div>
  if (!course) return <div className="load-error">Curso no encontrado. <Link to="/">Volver a mis cursos</Link></div>

  const graph = graphsByCourse[course.id]
  const studyConversationIds = getStudyConversationIds(course.id)
  const regularConversations = (conversationsByCourse[course.id] ?? []).filter(
    (conversation) => !studyConversationIds.has(conversation.id),
  )

  async function handleNewChat() {
    setCreatingChat(true)
    setChatError('')
    try {
      const conversation = await createConversation(courseId)
      navigate(`/cursos/${courseId}/chat?conversation=${encodeURIComponent(conversation.id)}`)
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'No se pudo iniciar un chat nuevo.')
    } finally {
      setCreatingChat(false)
    }
  }

  return (
    <section className="course-page">
      <header className={`course-hero ${course.color}-course-hero`}>
        <div className="course-hero-top">
          <span className={`course-emblem ${course.color}-emblem`}>{course.icon}</span>
          <div className="course-hero-actions">
            <button className="course-settings-button" type="button" onClick={() => setShareCourseId(course.id)}><Users size={18} /><span>Compartir</span></button>
            <button className="course-settings-button" type="button" onClick={() => setSettingsCourseId(course.id)} aria-label="Configuración del curso"><Settings size={18} /><span>Configuración</span></button>
          </div>
        </div>
        <span className="eyebrow">TU ESPACIO DE APRENDIZAJE</span>
        <h1>{course.name}</h1>
        <p className="course-hero-description">{course.description || 'Un espacio para organizar tus materiales y avanzar en tus objetivos de aprendizaje.'}</p>
        <div className="course-hero-meta"><span><GraduationCap size={15} /> {course.subject || 'Curso personal'}</span><span><BookOpenCheck size={15} /> {course.totalConcepts ? `${course.progress}% dominado · ${course.masteredConcepts ?? 0} de ${course.totalConcepts} conceptos` : 'Sin conceptos todavía'}</span></div>
        <div className="course-progress-track"><span style={{ width: `${Math.max(0, Math.min(100, course.progress))}%` }} /></div>
      </header>

      <div className="course-content-heading">
        <div>
          <span className="eyebrow">SIGUE APRENDIENDO</span>
          <h2>Tu curso, a tu manera</h2><p>Encuentra aquí todo lo que necesitas para avanzar.</p>
          {chatError && <p className="chat-create-error" role="alert">{chatError}</p>}
        </div>
        <button type="button" className="primary-button" disabled={creatingChat} onClick={() => void handleNewChat()}><Plus size={16} />{creatingChat ? 'Creando chat…' : 'Nuevo chat'}</button>
      </div>
      <div className="course-destination-grid">
        {destinations.map(({ title, description: detail, label, icon: Icon, href }) => (
          <Link className="course-destination-card" to={href(course.id, regularConversations[0]?.id)} key={title}>
            <span className="course-destination-icon"><Icon size={19} /></span>
            <h3>{title}</h3><p>{detail}</p>
            <span className="course-destination-link">{label}<ArrowRight size={14} /></span>
          </Link>
        ))}
      </div>
      <section className="course-objective-card"><div className="objective-card-icon"><Check size={17} /></div><div><span className="eyebrow">OBJETIVOS DEL CURSO</span><p>{course.objectives || 'Aún no has definido tus objetivos. Añádelos desde la configuración para tenerlos siempre presentes.'}</p></div>{course.myRole === 'coordinator' && <button type="button" onClick={() => setSettingsCourseId(course.id)} aria-label="Editar objetivos"><Pencil size={15} /></button>}</section>
      {graph?.nodes.length ? <p className="course-graph-note">Tu mapa de conceptos ya tiene {graph.nodes.length} conceptos. <Link to={`/cursos/${course.id}/grafo`}>Explorarlo <ArrowRight size={13} /></Link></p> : null}

      {shareCourseId === course.id && <CourseInvitationPanel key={course.id} course={course} onClose={() => setShareCourseId(null)} />}
      {settingsCourseId === course.id && <CourseSettingsPanel key={course.id} course={course} onClose={() => setSettingsCourseId(null)} />}
    </section>
  )
}
