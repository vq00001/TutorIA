import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { LoaderCircle, Sparkles } from 'lucide-react'

import { requestExamGeneration } from '../../services/examsApi'
import { sendExamGenerationToBackground, trackExamGeneration } from '../../services/examGenerations'
import type { ExamDifficulty, ExamKind, ExamQuestionType } from '../../types/exams'
import { useToast } from '../../contexts/ToastContext'

export interface ExamTopic {
  /** Identificador del concepto en el grafo del curso. */
  id: string
  label: string
}

const FORMATS: [ExamQuestionType, string][] = [
  ['alternatives', 'Alternativas'],
  ['multiple', 'Selección múltiple'],
  ['development', 'Desarrollo'],
  ['true-false', 'Verdadero y falso'],
]
const KINDS: [ExamKind, string][] = [
  ['practice', 'Práctica personal'],
  ['diagnostic', 'Diagnóstico'],
]
const DIFFICULTIES: [ExamDifficulty, string][] = [
  ['easy', 'Básica'],
  ['medium', 'Intermedia'],
  ['hard', 'Avanzada'],
]
const DURATIONS = [10, 15, 20, 30, 45, 60, 90, 120]
const MAX_QUESTIONS = 20

/** Formulario para configurar y solicitar un examen personal sobre conceptos del curso. */
export function ExamBuilder({
  courseId,
  topics,
  onGenerate,
}: {
  courseId: string
  topics: ExamTopic[]
  onGenerate: (examId: string) => void
}) {
  const [kind, setKind] = useState<ExamKind>('practice')
  const [selectedTopics, setSelectedTopics] = useState<string[]>([])
  const [difficulty, setDifficulty] = useState<ExamDifficulty>('medium')
  const [questionCount, setQuestionCount] = useState('10')
  const [durationMinutes, setDurationMinutes] = useState(30)
  const [formats, setFormats] = useState<ExamQuestionType[]>(['alternatives'])
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  // Una misma configuración reutiliza la clave: reintentar no crea otra generación.
  const request = useRef<{ fingerprint: string; key: string } | null>(null)
  const controller = useRef<AbortController | null>(null)
  // Trabajo que se espera en pantalla; al dejar de esperarlo pasa a segundo plano.
  const waitingJob = useRef<string | null>(null)

  useEffect(
    () => () => {
      controller.current?.abort()
      if (waitingJob.current) sendExamGenerationToBackground(waitingJob.current)
    },
    [],
  )

  const count = Number(questionCount)
  const validCount = Number.isInteger(count) && count >= 1 && count <= MAX_QUESTIONS
  const availableIds = new Set(topics.map((topic) => topic.id))
  const conceptIds = selectedTopics.filter((id) => availableIds.has(id))
  const allTopicsSelected = topics.length > 0 && conceptIds.length === topics.length

  // Deja de esperar en pantalla: la generación sigue y se avisa con un toast al terminar.
  const stopWaiting = () => {
    if (waitingJob.current) sendExamGenerationToBackground(waitingJob.current)
    waitingJob.current = null
    request.current = null
    setBusy(false)
  }

  const toggle = <T,>(value: T, current: T[], set: (values: T[]) => void) => {
    set(current.includes(value) ? current.filter((item) => item !== value) : [...current, value])
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !validCount || !conceptIds.length || !formats.length) return
    const input = {
      conceptIds,
      questionCount: count,
      kind,
      difficulty,
      durationMinutes,
      formats,
    }
    const fingerprint = JSON.stringify(input)
    if (request.current?.fingerprint !== fingerprint) {
      request.current = { fingerprint, key: crypto.randomUUID() }
    }
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    let jobId: string | null = null
    try {
      const generation = await requestExamGeneration(courseId, input, {
        idempotencyKey: request.current.key,
        signal: abort.signal,
      })
      jobId = generation.jobId
      waitingJob.current = jobId
      const exam = await trackExamGeneration({
        ...generation,
        courseId,
        requestedAt: Date.now(),
        background: false,
      })
      // Si pasó a segundo plano, el aviso global ya informó el resultado.
      if (waitingJob.current !== jobId) return
      waitingJob.current = null
      request.current = null
      onGenerate(exam.examId)
    } catch (cause) {
      if (abort.signal.aborted || (jobId && waitingJob.current !== jobId)) return
      waitingJob.current = null
      toast.showError(cause instanceof Error ? cause.message : 'No se pudo generar el examen.')
    } finally {
      if (!abort.signal.aborted && (!jobId || waitingJob.current === null)) setBusy(false)
    }
  }

  return (
    <form className="exam-builder" onSubmit={handleSubmit}>
      <div className="exam-aside-heading">
        <div className="builder-icon">
          <Sparkles size={16} />
        </div>
        <div>
          <h2>Crea un examen personal</h2>
          <p>Practica a tu ritmo con TutorIA</p>
        </div>
      </div>

      <label className="exam-field">
        Tipo de examen
        <select value={kind} onChange={(event) => setKind(event.target.value as ExamKind)}>
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="exam-topic-field">
        <legend>
          Conceptos <small>Selecciona uno o más</small>
        </legend>
        {topics.length ? (
          <>
            <button
              className="exam-select-all"
              type="button"
              onClick={() => setSelectedTopics(allTopicsSelected ? [] : topics.map((t) => t.id))}
            >
              {allTopicsSelected ? 'Quitar selección' : 'Seleccionar todos'}
            </button>
            <div className="exam-topic-options" aria-label="Conceptos disponibles">
              {topics.map((topic) => (
                <label className="exam-check" key={topic.id}>
                  <input
                    type="checkbox"
                    checked={selectedTopics.includes(topic.id)}
                    onChange={() => toggle(topic.id, selectedTopics, setSelectedTopics)}
                  />
                  {topic.label}
                </label>
              ))}
            </div>
          </>
        ) : (
          <p className="context-empty">
            El curso aún no tiene conceptos. Agrega material para generar su mapa.
          </p>
        )}
      </fieldset>

      <div className="exam-field-row">
        <label className="exam-field">
          Dificultad
          <select
            value={difficulty}
            onChange={(event) => setDifficulty(event.target.value as ExamDifficulty)}
          >
            {DIFFICULTIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="exam-field">
          Preguntas
          <input
            type="number"
            min="1"
            max={MAX_QUESTIONS}
            step="1"
            value={questionCount}
            onChange={(event) => setQuestionCount(event.target.value)}
            aria-invalid={!validCount}
          />
        </label>
      </div>

      <label className="exam-field">
        Duración
        <select
          value={durationMinutes}
          onChange={(event) => setDurationMinutes(Number(event.target.value))}
        >
          {DURATIONS.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes} min
            </option>
          ))}
        </select>
      </label>

      <fieldset className="exam-format-field">
        <legend>Formato</legend>
        <div>
          {FORMATS.map(([value, label]) => (
            <label className="exam-check" key={value}>
              <input
                type="checkbox"
                checked={formats.includes(value)}
                onChange={() => toggle(value, formats, setFormats)}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <button
        className="primary-button exam-generate"
        type="submit"
        disabled={busy || !conceptIds.length || !formats.length || !validCount}
      >
        {busy ? (
          <>
            Preparando
            <div className="spinner" aria-hidden="true"></div>
          </>
        ) : (
          <>
            <Sparkles size={15} /> Generar examen
          </>
        )}
      </button>

      <div aria-live="polite">
        {busy && (
          <small className="exam-hint">
            Generar el examen puede tardar unos minutos. Si sales de esta página, aparecerá en tu
            lista cuando esté listo.
          </small>
        )}
        {!busy && !conceptIds.length && topics.length > 0 && (
          <small className="exam-hint">Elige al menos un concepto para continuar.</small>
        )}
        {!busy && !validCount && (
          <small className="exam-hint">Elige entre 1 y {MAX_QUESTIONS} preguntas.</small>
        )}
      </div>
      {busy && (
        <div className="exam-generating-backdrop">
          <div
            className="exam-generating-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="exam-generating-title"
            aria-describedby="exam-generating-text"
          >
            <LoaderCircle className="exam-generating-spinner" size={30} aria-hidden="true" />
            <h2 id="exam-generating-title">Generando tu examen…</h2>
            <p id="exam-generating-text">
              Puede tardar unos minutos. Te llevaremos al examen apenas esté listo; si sigues en
              segundo plano, te avisaremos cuando termine.
            </p>
            <button type="button" className="secondary-button" onClick={stopWaiting} autoFocus>
              Seguir en segundo plano
            </button>
          </div>
        </div>
      )}
    </form>
  )
}
