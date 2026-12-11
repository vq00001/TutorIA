import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, Check, CircleAlert, Clock3, FileText, RotateCcw, X } from 'lucide-react'
import { Link } from 'react-router-dom'

import {
  answerOutcome,
  pendingSelfAssessments,
  rubricCriteria,
  scoredPoints,
  SKIP_WARNING,
  skipImpact,
  skippedSelfAssessments,
  type AnswerOutcome,
  type SkipImpact,
} from '../../features/exams/examReview'
import { formatDuration, optionLetter, optionText } from '../../features/exams/examSession'
import { loadAttemptReview, selfAssessAnswer, skipSelfAssessment } from '../../services/examsApi'
import type { AttemptReview, ReviewedQuestion } from '../../types/exams'

const OUTCOME_LABEL: Record<AnswerOutcome, string> = {
  correct: 'Correcta',
  incorrect: 'Incorrecta',
  partial: 'Puntaje parcial',
  unanswered: 'Sin responder',
  pending: 'Pendiente de autoevaluación',
  skipped: 'Sin autoevaluar',
}

const questionAnchor = (questionId: string) => `review-question-${questionId}`

const formatPoints = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '')

/** Resultado de un intento entregado: puntaje, soluciones y autoevaluación del desarrollo. */
export function AttemptReviewView({
  courseId,
  examId,
  attemptId,
  title,
  canRetry,
  backTo,
  onRetry,
}: {
  courseId: string
  examId: string
  attemptId: string
  title: string
  canRetry: boolean
  backTo: string
  onRetry: () => void
}) {
  const [review, setReview] = useState<AttemptReview | null>(null)
  const [error, setError] = useState('')

  const refresh = useCallback(
    (signal?: AbortSignal) =>
      loadAttemptReview(courseId, examId, attemptId, signal)
        .then((loaded) => {
          setReview(loaded)
          setError('')
        })
        .catch((cause: unknown) => {
          if (signal?.aborted) return
          setError(cause instanceof Error ? cause.message : 'No se pudo cargar la revisión.')
        }),
    [courseId, examId, attemptId],
  )

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  if (error && !review) {
    return (
      <div className="load-error" role="alert">
        {error} <Link to={backTo}>Volver a exámenes</Link>
      </div>
    )
  }
  if (!review) return <div className="page-loading">Cargando revisión…</div>

  const pending = pendingSelfAssessments(review)
  const skipped = skippedSelfAssessments(review)
  const { earned, total } = scoredPoints(review)
  const unscored = skipped > 0 && review.scorePercent === null
  const goToFirstPending = () => {
    const first = review.questions.find((question) => question.answer.gradeStatus === 'needs_review')
    if (!first) return
    const target = document.getElementById(questionAnchor(first.questionId))
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    target?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
  }
  const duration = formatDuration(review.startedAt, review.submittedAt)
  return (
    <section className="take-exam-page exam-review-page">
      <header className="take-exam-header">
        <div className="take-exam-title">
          <Link to={backTo} aria-label="Volver a exámenes">
            <ArrowLeft size={16} />
          </Link>
          <h1>{title}</h1>
        </div>
        {canRetry && (
          <button className="secondary-button" onClick={onRetry}>
            <RotateCcw size={14} /> Nuevo intento
          </button>
        )}
      </header>

      <section className="exam-result-summary" aria-live="polite">
        <dl className="exam-result-banner">
          <div>
            <dt>Porcentaje</dt>
            <dd className="exam-result-percent">
              {review.scorePercent !== null ? `${review.scorePercent}%` : '—'}
            </dd>
          </div>
          <div>
            <dt>Puntaje</dt>
            <dd>
              {pending > 0 || unscored ? '—' : `${formatPoints(earned)} / ${formatPoints(total)} pts`}
            </dd>
          </div>
          <div>
            <dt>Tiempo</dt>
            <dd>
              <Clock3 size={14} aria-hidden="true" /> {duration ?? '—'}
            </dd>
          </div>
          <div>
            <dt>Intento</dt>
            <dd>N.º {review.attemptNo}</dd>
          </div>
        </dl>
        <div className="exam-result-notes">
          {pending > 0 ? (
            <SelfAssessmentChoice
              pending={pending}
              impact={skipImpact(review)}
              onSelfAssess={goToFirstPending}
              onSkip={async () => {
                await skipSelfAssessment(courseId, examId, attemptId)
                await refresh()
              }}
            />
          ) : skipped > 0 ? (
            <p>
              <Check size={15} aria-hidden="true" /> Resultados sin autoevaluación del desarrollo.
            </p>
          ) : (
            <p>
              <Check size={15} aria-hidden="true" /> Examen calificado.
            </p>
          )}
          {unscored ? (
            <p>
              Omitiste la autoevaluación y todas las preguntas eran de desarrollo: este intento no
              tiene puntaje y no cuenta para tu progreso.
            </p>
          ) : (
            <p>
              {skipped > 0
                ? 'Omitiste la autoevaluación: el puntaje considera solo las preguntas de corrección automática.'
                : 'El puntaje incluye tu autoevaluación del desarrollo.'}{' '}
              Tu progreso por concepto solo considera las preguntas de corrección automática
              {review.attemptNo > 1
                ? ' y el primer intento de cada examen, así que este reintento no lo modifica.'
                : '.'}{' '}
              <Link to={`/cursos/${courseId}/progreso`}>Ver tu progreso</Link>
            </p>
          )}
          {error && (
            <p className="exam-hint exam-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </section>

      <ol className="exam-review-list">
        {review.questions.map((question) => (
          <li key={question.questionId} id={questionAnchor(question.questionId)}>
            <ReviewedQuestionCard
              question={question}
              onSelfAssess={async (input) => {
                await selfAssessAnswer(
                  courseId,
                  examId,
                  attemptId,
                  question.answer.answerId,
                  input,
                )
                await refresh()
              }}
            />
          </li>
        ))}
      </ol>
    </section>
  )
}

function ReviewedQuestionCard({
  question,
  onSelfAssess,
}: {
  question: ReviewedQuestion
  onSelfAssess: (input: { points: number; feedback: string }) => Promise<void>
}) {
  const outcome = answerOutcome(question)
  const { answer } = question
  const selected = new Set(answer.selectedOptionIds)
  const correct = new Set(question.correctOptionIds)
  const criteria = rubricCriteria(question.rubric)

  return (
    <article className={`exam-review-question outcome-${outcome}`}>
      <div className="question-kicker">
        <span>Pregunta {question.position}</span>
        <span className={`review-outcome outcome-${outcome}`}>
          {outcome === 'correct' ? (
            <Check size={13} aria-hidden="true" />
          ) : outcome === 'incorrect' ? (
            <X size={13} aria-hidden="true" />
          ) : null}
          {OUTCOME_LABEL[outcome]}
          {answer.points !== null &&
            ` · ${formatPoints(answer.points)}/${formatPoints(question.maxPoints)} pts`}
        </span>
      </div>
      {question.topic && (
        <span className="question-topic">
          <b>Tema:</b> {question.topic}
        </span>
      )}
      <h2>{question.prompt}</h2>

      {question.type === 'development' ? (
        <div className="review-development">
          <div>
            <h3>Tu respuesta</h3>
            <p className="review-text">{answer.textAnswer?.trim() || 'Sin respuesta.'}</p>
          </div>
          {question.expectedAnswer && (
            <div>
              <h3>Respuesta esperada</h3>
              <p className="review-text">{question.expectedAnswer}</p>
            </div>
          )}
          {criteria.length > 0 && (
            <div>
              <h3>Rúbrica</h3>
              <ul className="review-rubric">
                {criteria.map((criterion, index) => (
                  <li key={`${criterion.name}-${index}`}>
                    <strong>{criterion.name}</strong>
                    {criterion.points !== undefined && <span> ({criterion.points} pts)</span>}
                    {criterion.description && <p>{criterion.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {answer.gradeStatus === 'needs_review' ? (
            <SelfAssessmentForm maxPoints={question.maxPoints} onSubmit={onSelfAssess} />
          ) : answer.gradeStatus === 'skipped' ? (
            <p className="exam-hint">
              No autoevaluaste esta respuesta, así que no cuenta para el puntaje.
            </p>
          ) : (
            answer.gradeMethod === 'manual' &&
            answer.feedback && (
              <div>
                <h3>Tu autoevaluación</h3>
                <p className="review-text">{answer.feedback}</p>
              </div>
            )
          )}
        </div>
      ) : (
        <ul className="review-options" aria-label="Opciones">
          {question.options.map((option, index) => {
            const isSelected = selected.has(option.id)
            const isCorrect = correct.has(option.id)
            const trueFalse = question.type === 'true-false'
            return (
              <li
                key={option.id}
                className={`review-option ${isCorrect ? 'is-correct' : ''} ${
                  isSelected && !isCorrect ? 'is-wrong' : ''
                }`}
              >
                <span
                  className={`review-option-mark ${trueFalse ? 'is-plain' : ''}`}
                  aria-hidden="true"
                >
                  {trueFalse ? (
                    isCorrect ? <Check size={14} /> : isSelected ? <X size={14} /> : null
                  ) : (
                    optionLetter(index)
                  )}
                </span>
                <span className="review-option-text">{optionText(option.text)}</span>
                <span className="review-option-tags">
                  {isSelected && <em>Tu respuesta</em>}
                  {isCorrect && <em>Correcta</em>}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      <div className="answer-feedback">
        <strong>Explicación</strong>
        <p>{question.explanation}</p>
      </div>

      {question.sources.length > 0 && (
        <p className="review-sources">
          <FileText size={13} aria-hidden="true" /> Fuentes:{' '}
          {question.sources.map((source) => source.title).join(' · ')}
        </p>
      )}
    </article>
  )
}

/** Pregunta si autoevaluar el desarrollo o ver ya los resultados, advirtiendo qué implica. */
function SelfAssessmentChoice({
  pending,
  impact,
  onSelfAssess,
  onSkip,
}: {
  pending: number
  impact: SkipImpact
  onSelfAssess: () => void
  onSkip: () => Promise<void>
}) {
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const skip = async () => {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await onSkip()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron mostrar los resultados.')
      setSaving(false)
    }
  }

  return (
    <div className="self-assessment-choice">
      <p className="exam-result-pending">
        <CircleAlert size={15} aria-hidden="true" /> Tienes {pending} respuesta
        {pending === 1 ? '' : 's'} de desarrollo por autoevaluar. ¿Quieres autoevaluarla
        {pending === 1 ? '' : 's'}?
      </p>
      {confirming ? (
        <div className="self-assessment-warning" role="alert">
          <p>{SKIP_WARNING[impact]}</p>
          <div className="self-assessment-choice-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setConfirming(false)}
              disabled={saving}
            >
              Volver
            </button>
            <button type="button" className="danger-button" onClick={skip} disabled={saving}>
              {saving ? 'Calculando…' : 'Ver resultados sin autoevaluar'}
            </button>
          </div>
        </div>
      ) : (
        <div className="self-assessment-choice-actions">
          <button type="button" className="primary-button" onClick={onSelfAssess}>
            Autoevaluar ahora
          </button>
          <button type="button" className="secondary-button" onClick={() => setConfirming(true)}>
            Ver resultados sin autoevaluar
          </button>
        </div>
      )}
      {error && (
        <p className="exam-hint exam-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function SelfAssessmentForm({
  maxPoints,
  onSubmit,
}: {
  maxPoints: number
  onSubmit: (input: { points: number; feedback: string }) => Promise<void>
}) {
  const [points, setPoints] = useState('')
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const value = Number(points)
  const validPoints = points !== '' && Number.isFinite(value) && value >= 0 && value <= maxPoints
  const valid = validPoints && feedback.trim().length > 0

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    setError('')
    try {
      await onSubmit({ points: Math.round(value * 100) / 100, feedback: feedback.trim() })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la autoevaluación.')
      setSaving(false)
    }
  }

  return (
    <form className="self-assessment" onSubmit={handleSubmit}>
      <h3>Autoevalúa tu respuesta</h3>
      <p>Compárala con la respuesta esperada y la rúbrica, y asígnate un puntaje.</p>
      <label className="exam-field">
        Puntaje (0 a {formatPoints(maxPoints)})
        <input
          type="number"
          min="0"
          max={maxPoints}
          step="0.25"
          value={points}
          onChange={(event) => setPoints(event.target.value)}
          aria-invalid={points !== '' && !validPoints}
          required
        />
      </label>
      <label className="exam-field">
        ¿Qué cubriste y qué te faltó?
        <textarea
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          maxLength={10000}
          rows={3}
          required
        />
      </label>
      {error && (
        <p className="exam-hint exam-error" role="alert">
          {error}
        </p>
      )}
      <button className="primary-button" type="submit" disabled={!valid || saving}>
        {saving ? 'Guardando…' : 'Guardar autoevaluación'}
      </button>
    </form>
  )
}
