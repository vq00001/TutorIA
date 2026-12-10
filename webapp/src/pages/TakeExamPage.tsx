import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, Bookmark, Check, Clock3, Flag, Send } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { AttemptReviewView } from '../components/exams/AttemptReviewView'
import { useAppData } from '../contexts/AppDataContext'
import {
  AUTO_SUBMIT_MARGIN_SECONDS,
  LOW_TIME_SECONDS,
  clearDraft,
  formatRemaining,
  isAnswered,
  loadDraft,
  optionLetter,
  optionText,
  remainingSeconds,
  saveDraft,
  toggleOption,
} from '../features/exams/examSession'
import {
  ExamApiError,
  loadExamAttempt,
  loadExamDefinition,
  startExamAttempt,
  submitExam,
} from '../services/examsApi'
import type { DraftAnswers, ExamAttempt, ExamDefinition } from '../types/exams'

const errorMessage = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback

/**
 * Ruta de rendición. Sin ?attempt= inicia (o recupera) el intento abierto y
 * reemplaza la URL, así recargar la página conserva el mismo intento.
 */
export function TakeExamPage() {
  const { courseId = '', examId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const attemptId = searchParams.get('attempt')
  const navigate = useNavigate()
  const { status, courses, loadError } = useAppData()
  const course = courses.find((item) => item.id === courseId)
  const [startError, setStartError] = useState('')

  useEffect(() => {
    if (attemptId || !courseId || !examId) return
    let active = true
    setStartError('')
    startExamAttempt(courseId, examId)
      .then((attempt) => {
        if (active) navigate(`?attempt=${encodeURIComponent(attempt.id)}`, { replace: true })
      })
      .catch((cause: unknown) => {
        if (!active) return
        setStartError(
          cause instanceof ExamApiError && cause.code === 'EXAM_UNAVAILABLE'
            ? 'Este examen fue retirado porque se eliminó una de sus fuentes.'
            : errorMessage(cause, 'No se pudo iniciar el examen.'),
        )
      })
    return () => {
      active = false
    }
  }, [attemptId, courseId, examId, navigate])

  if (status === 'loading') return <div className="page-loading">Cargando examen…</div>
  if (status === 'error') {
    return <div className="load-error">No se pudo cargar el curso. {loadError}</div>
  }
  if (!course) {
    return (
      <div className="load-error">
        Curso no encontrado. <Link to="/">Volver a mis cursos</Link>
      </div>
    )
  }
  const backTo = `/cursos/${course.id}/examenes`
  if (startError) {
    return (
      <div className="load-error" role="alert">
        {startError} <Link to={backTo}>Volver a exámenes</Link>
      </div>
    )
  }
  if (!attemptId) return <div className="page-loading">Preparando tu intento…</div>

  return (
    <AttemptSession
      key={`${examId}:${attemptId}`}
      courseId={course.id}
      examId={examId}
      attemptId={attemptId}
      backTo={backTo}
    />
  )
}

type SessionProps = { courseId: string; examId: string; attemptId: string; backTo: string }

/** Carga examen e intento; el key del padre reinicia todo al cambiar de intento. */
function AttemptSession({ courseId, examId, attemptId, backTo }: SessionProps) {
  const navigate = useNavigate()
  const [exam, setExam] = useState<ExamDefinition | null>(null)
  const [attempt, setAttempt] = useState<ExamAttempt | null>(null)
  const [loadFailure, setLoadFailure] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      loadExamDefinition(courseId, examId, controller.signal),
      loadExamAttempt(courseId, examId, attemptId, controller.signal),
    ])
      .then(([definition, loadedAttempt]) => {
        setExam(definition)
        setAttempt(loadedAttempt)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setLoadFailure(errorMessage(cause, 'No se pudo cargar el examen.'))
        }
      })
    return () => controller.abort()
  }, [courseId, examId, attemptId])

  if (loadFailure) {
    return (
      <div className="load-error" role="alert">
        {loadFailure} <Link to={backTo}>Volver a exámenes</Link>
      </div>
    )
  }
  if (!exam || !attempt) return <div className="page-loading">Cargando examen…</div>

  const retry = () => navigate(`/cursos/${courseId}/examen/${exam.id}`)
  if (attempt.status === 'in_progress') {
    return (
      <ExamRunner
        courseId={courseId}
        exam={exam}
        attempt={attempt}
        backTo={backTo}
        onFinished={setAttempt}
      />
    )
  }
  if ((attempt.status === 'graded' || attempt.status === 'needs_review') && exam.status === 'ready') {
    return (
      <AttemptReviewView
        courseId={courseId}
        examId={exam.id}
        attemptId={attempt.id}
        title={exam.title}
        canRetry
        backTo={backTo}
        onRetry={retry}
      />
    )
  }
  return <AttemptOutcome exam={exam} attempt={attempt} backTo={backTo} onRetry={retry} />
}

/** Estado de un intento que ya no se puede rendir. */
function AttemptOutcome({
  exam,
  attempt,
  backTo,
  onRetry,
}: {
  exam: ExamDefinition
  attempt: ExamAttempt
  backTo: string
  onRetry: () => void
}) {
  const retired = attempt.status === 'invalidated' || exam.status === 'invalidated'
  const messages: Record<ExamAttempt['status'], string> = {
    in_progress: '',
    expired:
      'El plazo de este intento venció antes de la entrega, así que no se registraron respuestas.',
    graded: 'Examen entregado y calificado.',
    needs_review: 'Examen entregado. Falta autoevaluar tus respuestas de desarrollo.',
    invalidated:
      'Este examen fue retirado porque se eliminó una de sus fuentes. Sus preguntas ya no están disponibles.',
  }
  return (
    <section className="take-exam-page">
      <ExamHeader title={exam.title} backTo={backTo} />
      <div className="exam-status-card" role="status">
        <Check size={18} aria-hidden="true" />
        <div>
          <strong>{messages[attempt.status]}</strong>
          {attempt.scorePercent !== null && <p>Puntaje: {attempt.scorePercent}%</p>}
        </div>
        <div className="exam-status-actions">
          {!retired && attempt.status === 'expired' && (
            <button className="primary-button" onClick={onRetry}>
              Comenzar un nuevo intento
            </button>
          )}
          <Link className="secondary-button" to={backTo}>
            Volver a exámenes
          </Link>
        </div>
      </div>
    </section>
  )
}

function ExamHeader({
  title,
  backTo,
  children,
}: {
  title: string
  backTo: string
  children?: ReactNode
}) {
  return (
    <header className="take-exam-header">
      <div className="take-exam-title">
        <Link to={backTo} aria-label="Volver a exámenes">
          <ArrowLeft size={16} />
        </Link>
        <h1>{title}</h1>
      </div>
      {children}
    </header>
  )
}

function ExamTimer({ seconds }: { seconds: number }) {
  const low = seconds <= LOW_TIME_SECONDS
  return (
    <div className={`exam-timer ${low ? 'is-low' : ''}`}>
      <Clock3 size={15} aria-hidden="true" />
      <span>Tiempo restante</span>
      <strong role="timer" aria-live={low ? 'polite' : 'off'}>
        {formatRemaining(seconds)}
      </strong>
    </div>
  )
}

/** Rendición de un intento abierto: respuestas, borrador local, plazo y entrega. */
function ExamRunner({
  courseId,
  exam,
  attempt,
  backTo,
  onFinished,
}: {
  courseId: string
  exam: ExamDefinition
  attempt: ExamAttempt
  backTo: string
  onFinished: (attempt: ExamAttempt) => void
}) {
  const navigate = useNavigate()
  const questions = exam.questions
  const questionIds = useMemo(() => questions.map((question) => question.id), [questions])
  const [initialDraft] = useState(() => loadDraft(localStorage, attempt.id, questionIds))
  const [answers, setAnswers] = useState<DraftAnswers>(initialDraft.answers)
  const [flagged, setFlagged] = useState<string[]>(initialDraft.flagged)
  const [activeQuestion, setActiveQuestion] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const submitted = useRef(false)

  // El borrador se guarda en cada cambio: cerrar la pestaña no pierde respuestas.
  useEffect(() => {
    if (!submitted.current) saveDraft(localStorage, attempt.id, { answers, flagged })
  }, [answers, flagged, attempt.id])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const seconds = remainingSeconds(attempt.deadlineAt, now)
  const answeredCount = questions.filter((question) => isAnswered(answers[question.id])).length
  const unanswered = questions.length - answeredCount
  const progress = questions.length ? Math.round((answeredCount / questions.length) * 100) : 0
  const current = questions[activeQuestion]

  const submit = useCallback(async () => {
    if (submitted.current) return
    submitted.current = true
    setSubmitting(true)
    setConfirming(false)
    setSubmitError('')
    try {
      const result = await submitExam(courseId, exam.id, attempt.id, answers)
      clearDraft(localStorage, attempt.id)
      onFinished(result)
    } catch (cause) {
      if (cause instanceof ExamApiError && cause.code === 'ATTEMPT_EXPIRED') {
        clearDraft(localStorage, attempt.id)
        onFinished({ ...attempt, status: 'expired' })
        return
      }
      submitted.current = false
      setSubmitError(errorMessage(cause, 'No se pudo entregar el examen.'))
      setSubmitting(false)
    }
  }, [answers, attempt, courseId, exam.id, onFinished])

  // Entrega automática antes del plazo para no perder las respuestas.
  useEffect(() => {
    if (seconds <= AUTO_SUBMIT_MARGIN_SECONDS && !submitted.current) void submit()
  }, [seconds, submit])

  const requestSubmit = () => {
    if (unanswered > 0) setConfirming(true)
    else void submit()
  }

  const toggleFlag = (questionId: string) =>
    setFlagged((old) =>
      old.includes(questionId) ? old.filter((id) => id !== questionId) : [...old, questionId],
    )

  return (
    <section className="take-exam-page">
      <ExamHeader title={exam.title} backTo={backTo}>
        <button className="secondary-button" onClick={() => navigate(backTo)} disabled={submitting}>
          <Bookmark size={15} /> Guardar y salir
        </button>
      </ExamHeader>

      <div className="take-exam-layout">
        <main className="question-panel">
          <div className="question-progress">
            <div>
              <span>Progreso</span>
              <strong>
                {answeredCount} de {questions.length} respondidas
              </strong>
            </div>
            <span>{progress}%</span>
            <div className="progress-track">
              <i style={{ width: `${progress}%` }} />
            </div>
          </div>

          {current ? (
            <article className="exam-question">
              <div className="question-kicker">
                <span>
                  Pregunta {activeQuestion + 1} de {questions.length}
                </span>
                <button
                  className={flagged.includes(current.id) ? 'flag-button flagged' : 'flag-button'}
                  onClick={() => toggleFlag(current.id)}
                  aria-pressed={flagged.includes(current.id)}
                >
                  <Flag size={15} aria-hidden="true" />
                  {flagged.includes(current.id) ? 'Marcada' : 'Marcar pregunta'}
                </button>
              </div>

              {current.topic && (
                <span className="question-topic">
                  <b>Tema:</b> {current.topic}
                </span>
              )}
              <h2 id={`question-${current.id}`}>{current.prompt}</h2>

              {current.type === 'development' ? (
                <label className="development-answer">
                  <span>Tu respuesta</span>
                  <textarea
                    value={
                      typeof answers[current.id] === 'string' ? (answers[current.id] as string) : ''
                    }
                    onChange={(event) =>
                      setAnswers((old) => ({ ...old, [current.id]: event.target.value }))
                    }
                    placeholder="Escribe tu respuesta…"
                    maxLength={20000}
                    disabled={submitting}
                    rows={7}
                  />
                </label>
              ) : (
                <div
                  className="answer-options"
                  role={current.type === 'multiple' ? 'group' : 'radiogroup'}
                  aria-labelledby={`question-${current.id}`}
                >
                  {current.options.map((option, index) => {
                    const multiple = current.type === 'multiple'
                    const value = answers[current.id]
                    const selected = Array.isArray(value) && value.includes(option.id)
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role={multiple ? 'checkbox' : 'radio'}
                        aria-checked={selected}
                        className={`answer-option ${selected ? 'selected' : ''}`}
                        disabled={submitting}
                        onClick={() =>
                          setAnswers((old) => ({
                            ...old,
                            [current.id]: toggleOption(old[current.id], option.id, multiple),
                          }))
                        }
                      >
                        {current.type !== 'true-false' && (
                          <span className="answer-marker" aria-hidden="true">
                            {multiple ? (selected ? '✓' : '') : optionLetter(index)}
                          </span>
                        )}
                        <span>{optionText(option.text)}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </article>
          ) : (
            <p className="exam-empty">Este examen no tiene preguntas disponibles.</p>
          )}

          <div className="question-navigation">
            <button
              className="secondary-button"
              disabled={activeQuestion === 0}
              onClick={() => setActiveQuestion((index) => index - 1)}
            >
              Anterior
            </button>
            <span>
              {questions.length ? activeQuestion + 1 : 0} / {questions.length}
            </span>
            <button
              className="primary-button"
              disabled={activeQuestion >= questions.length - 1}
              onClick={() => setActiveQuestion((index) => index + 1)}
            >
              Siguiente
            </button>
          </div>
        </main>

        <aside className="take-exam-aside">
          <ExamTimer seconds={seconds} />

          <section className="question-overview">
            <div className="overview-heading">
              <div>
                <h2>Preguntas</h2>
                <p>Selecciona un número para navegar</p>
              </div>
              <span>{questions.length}</span>
            </div>
            <div className="question-number-grid">
              {questions.map((question, index) => {
                const answered = isAnswered(answers[question.id])
                const isFlagged = flagged.includes(question.id)
                return (
                  <button
                    key={question.id}
                    onClick={() => setActiveQuestion(index)}
                    aria-current={activeQuestion === index ? 'step' : undefined}
                    className={`question-number ${activeQuestion === index ? 'current' : ''} ${
                      answered ? 'answered' : ''
                    } ${isFlagged ? 'is-flagged' : ''}`}
                    aria-label={`Pregunta ${index + 1}${
                      answered ? ', respondida' : ', sin responder'
                    }${isFlagged ? ', marcada' : ''}`}
                  >
                    {isFlagged && <Flag size={11} fill="currentColor" aria-hidden="true" />}
                    {index + 1}
                  </button>
                )
              })}
            </div>
            <div className="overview-legend">
              <span>
                <i className="legend-answered" />
                Respondida
              </span>
              <span>
                <i />
                Sin responder
              </span>
              <span>
                <Flag size={11} aria-hidden="true" />
                Marcada
              </span>
            </div>
          </section>

          {confirming && (
            <div className="exam-confirm" role="alertdialog" aria-label="Confirmar entrega">
              <p>
                Tienes {unanswered} pregunta{unanswered === 1 ? '' : 's'} sin responder. ¿Entregar
                de todos modos?
              </p>
              <div>
                <button className="secondary-button" onClick={() => setConfirming(false)}>
                  Seguir respondiendo
                </button>
                <button className="danger-button" onClick={() => void submit()}>
                  Entregar
                </button>
              </div>
            </div>
          )}

          {submitError && (
            <p className="exam-hint exam-error" role="alert">
              {submitError}
            </p>
          )}

          {/* Durante la confirmación solo quedan sus dos botones. */}
          {!confirming && (
            <button className="submit-exam-button" onClick={requestSubmit} disabled={submitting}>
              {submitting ? (
                'Entregando…'
              ) : (
                <>
                  <Send size={16} /> Entregar examen
                </>
              )}
            </button>
          )}
        </aside>
      </div>
    </section>
  )
}
