import { ArrowRight, Ban, CalendarDays, CheckCircle2, CircleDashed, Clock3, PenLine, PlayCircle, TimerOff } from 'lucide-react'
import { Link } from 'react-router-dom'
import { EXAM_STATE_LABEL, examState, type ExamState } from '../../features/exams/examList'
import type { ExamSummary } from '../../types/exams'

const STATE_ICON: Record<ExamState, typeof CheckCircle2> = {
  available: CircleDashed,
  in_progress: PlayCircle,
  expired: TimerOff,
  needs_review: PenLine,
  completed: CheckCircle2,
  retired: Ban,
}

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' })

/** Tarjeta de un examen personal con su estado y la acción que corresponde. */
export function ExamCard({ exam, courseId }: { exam: ExamSummary; courseId: string }) {
  const state = examState(exam)
  const attempt = exam.lastAttempt
  const examPath = `/cursos/${courseId}/examen/${exam.id}`
  const attemptPath = attempt ? `${examPath}?attempt=${attempt.id}` : examPath
  const Icon = STATE_ICON[state]
  // Un examen retirado conserva el puntaje de su último intento calificado.
  const score = state === 'completed' || state === 'retired' ? attempt?.scorePercent ?? null : null
  const dateLabel =
    (state === 'completed' || state === 'retired') && attempt?.submittedAt
      ? `Rendido el ${formatDate(attempt.submittedAt)}`
      : `Creado el ${formatDate(exam.publishedAt)}`

  return <article className={`exam-card state-${state}`}>
    <div className="exam-card-icon" aria-hidden="true"><Icon size={19} /></div>
    <div className="exam-card-content">
      <div className="exam-card-title-row">
        <div><span className="exam-type-label">{exam.type}</span><h3>{exam.title}</h3></div>
        {score !== null && <span className="exam-score">{score}%</span>}
        {state === 'completed' && score === null && <span className="exam-score is-unscored">Sin puntaje</span>}
      </div>
      <div className="exam-meta">
        <span className="exam-state-badge"><Icon size={13} aria-hidden="true" />{EXAM_STATE_LABEL[state]}</span>
        <span><CalendarDays size={14} />{dateLabel}</span>
        <span><Clock3 size={14} />{exam.durationMinutes} min</span>
        <span>{exam.questionCount} {exam.questionCount === 1 ? 'pregunta' : 'preguntas'}</span>
      </div>
      {state === 'retired' && <p className="exam-card-note">Se eliminó una de sus fuentes: ya no se puede rendir ni revisar. {score !== null ? 'Se conserva tu puntaje y su aporte a tu progreso.' : ''}</p>}
      {state === 'expired' && <p className="exam-card-note">El último intento venció sin entregarse. Puedes comenzar uno nuevo.</p>}
    </div>
    <div className="exam-card-actions">
      {state === 'in_progress' && <Link className="primary-button" to={attemptPath}>Continuar <ArrowRight size={15} /></Link>}
      {state === 'needs_review' && <Link className="primary-button" to={attemptPath}>Autoevaluar <ArrowRight size={15} /></Link>}
      {state === 'completed' && <Link className="secondary-button" to={attemptPath}>Ver resultado <ArrowRight size={14} /></Link>}
      {(state === 'available' || state === 'expired') && <Link className="primary-button" to={examPath}>Comenzar <ArrowRight size={15} /></Link>}
      {state === 'completed' && <Link className="secondary-button" to={examPath}>Reintentar <ArrowRight size={14} /></Link>}
    </div>
  </article>
}
