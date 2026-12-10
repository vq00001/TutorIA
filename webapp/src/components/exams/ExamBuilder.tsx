
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Sparkles } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'

const FORMATS = [
  ['alternatives', 'Alternativas'],
  ['multiple', 'Selección múltiple'],
  ['development', 'Desarrollo'],
  ['true-false', 'Verdadero y falso'],
]

/** Formulario modular para configurar y solicitar un examen personal. */
export function ExamBuilder({
  courseId,
  topics,
  onGenerate,
}: {
  courseId: string
  topics: string[]
  onGenerate: (examId: string, attemptId: string) => void
}) {
  const [type, setType] = useState('Práctica personal')
  const [selectedTopics, setSelectedTopics] = useState<string[]>([])
  const [difficulty, setDifficulty] = useState('Intermedia')
  const [questionCount, setQuestionCount] = useState(10)
  const [formats, setFormats] = useState<string[]>(['alternatives'])
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const allTopicsSelected =
    topics.length > 0 &&
    topics.every((topic) => selectedTopics.includes(topic))

  const toggle = (
    value: string,
    current: string[],
    set: (values: string[]) => void,
  ) => {
    set(
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    )
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const progressId = toast.showProgress('Solicitando examen…')

    try {
      const { generatePersonalExam } = await import('../../services/examsApi')

      const exam = await generatePersonalExam(courseId, {
        topics: selectedTopics,
        questionCount,
        formats,
      }, (attempts, maxAttempts, state) => {
        toast.updateProgress(
          progressId,
          state === 'queued' ? 'Examen en espera de generación…' : 'Generando examen…',
          state === 'queued'
            ? `En cola · ${maxAttempts} intentos disponibles`
            : `Intento ${attempts} de ${maxAttempts}`,
        )
      })

      toast.dismiss(progressId)
      onGenerate(exam.examId, exam.attemptId)
    } catch (error) {
      toast.dismiss(progressId)
      toast.showError(error instanceof Error ? error.message : 'No se pudo generar el examen.')
    } finally {
      setBusy(false)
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
        <select
          value={type}
          onChange={(event) => setType(event.target.value)}
        >
          <option>Práctica personal</option>
          <option>Diagnóstico</option>
          <option>Repaso</option>
          <option>Simulacro</option>
        </select>
      </label>

      <fieldset className="exam-topic-field">
        <legend>
          Temas <small>Selecciona uno o más</small>
        </legend>

        {topics.length ? (
          <>
            <button
              className="exam-select-all"
              type="button"
              onClick={() =>
                setSelectedTopics(allTopicsSelected ? [] : topics)
              }
            >
              {allTopicsSelected ? 'Quitar selección' : 'Seleccionar todos'}
            </button>

            <div className="exam-topic-options" aria-label="Temas disponibles">
              {topics.map((topic) => (
                <label className="exam-check" key={topic}>
                  <input
                    type="checkbox"
                    checked={selectedTopics.includes(topic)}
                    onChange={() =>
                      toggle(topic, selectedTopics, setSelectedTopics)
                    }
                  />
                  {topic}
                </label>
              ))}
            </div>
          </>
        ) : (
          <p className="context-empty">No hay temas para seleccionar.</p>
        )}
      </fieldset>

      <div className="exam-field-row">
        <label className="exam-field">
          Dificultad
          <select
            value={difficulty}
            onChange={(event) => setDifficulty(event.target.value)}
          >
            <option>Básica</option>
            <option>Intermedia</option>
            <option>Avanzada</option>
          </select>
        </label>

        <label className="exam-field">
          Preguntas
          <input
            type="number"
            min="1"
            max="50"
            value={questionCount}
            onChange={(event) =>
              setQuestionCount(Number(event.target.value))
            }
          />
        </label>
      </div>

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
        disabled={busy || !selectedTopics.length || !formats.length}
      >
        {busy ? (
          <>
            Preparando
            <div className="spinner"></div>

          </>
        ) : (
          <>
            <Sparkles size={15} /> Generar examen
          </>
        )}
      </button>

      {!selectedTopics.length && (
        <small className="exam-hint">
          Elige al menos un tema para continuar.
        </small>
      )}
    </form>
  )
}
