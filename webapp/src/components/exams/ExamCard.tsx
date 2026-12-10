import { CalendarDays, Clock3, ArrowRight, CheckCircle2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ExamSummary } from '../../types/exams'

/** Tarjeta compacta compartida por los exámenes próximos, disponibles e históricos. */
export function ExamCard({ exam, courseId }: { exam: ExamSummary; courseId: string }) {
  const attempt = exam.lastAttempt
  const examPath = `/cursos/${courseId}/examen/${exam.id}`
  const attemptPath = attempt ? `${examPath}?attempt=${attempt.id}` : examPath
  const inProgress = attempt?.status === 'in_progress'
  const submitted = attempt?.status === 'graded' || attempt?.status === 'needs_review'
  const available = exam.status === 'available'
  const date = new Date(exam.scheduledAt)
  const dateLabel = available ? 'Disponible ahora' : date.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' })
  const score = attempt?.status === 'graded' ? attempt.scorePercent : null

  return <article className="exam-card">
    <div className={`exam-card-icon ${submitted ? 'is-complete' : available ? 'is-available' : ''}`}>{submitted ? <CheckCircle2 size={19} /> : <CalendarDays size={19} />}</div>
    <div className="exam-card-content">
      <div className="exam-card-title-row"><div><span className="exam-type-label">{exam.type}</span><h3>{exam.title}</h3></div>{score !== null && <span className="exam-score">{score}%</span>}</div>
      <div className="exam-meta"><span><CalendarDays size={14} />{dateLabel}</span><span><Clock3 size={14} />{exam.durationMinutes} min</span><span>{exam.questionCount} preguntas</span></div>
      <div className="exam-topics">{exam.topics.map((topic) => <span key={topic}>{topic}</span>)}</div>
    </div>
    <div className="exam-card-actions">
      {inProgress && <Link className="primary-button" to={attemptPath}>Continuar <ArrowRight size={15} /></Link>}
      {submitted && <Link className="secondary-button" to={attemptPath}>{attempt?.status === 'needs_review' ? 'Autoevaluar' : 'Ver resultado'} <ArrowRight size={14} /></Link>}
      {!inProgress && available && <Link className={submitted ? 'secondary-button' : 'primary-button'} to={examPath}>{submitted ? 'Reintentar' : 'Comenzar'} <ArrowRight size={15} /></Link>}
    </div>
  </article>
}
