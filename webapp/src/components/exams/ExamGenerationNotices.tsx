import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

import { useToast } from '../../contexts/ToastContext'
import {
  resumeExamGenerations,
  subscribeExamGenerations,
  type PendingExamGeneration,
} from '../../services/examGenerations'

/**
 * Avisos globales de exámenes generados en segundo plano: un toast de progreso mientras
 * se generan y otro al terminar, con acceso directo al examen. Se monta una vez en la app.
 */
export function ExamGenerationNotices() {
  const toast = useToast()
  const navigate = useNavigate()
  // BrowserRouter cambia `navigate` en cada navegación: se lee por referencia para no
  // volver a suscribirse (y duplicar avisos) al cambiar de página.
  const latest = useRef({ toast, navigate })
  latest.current = { toast, navigate }

  useEffect(() => {
    const progress = new Map<string, number>()
    const showProgress = (generation: PendingExamGeneration) => {
      if (!generation.background || progress.has(generation.jobId)) return
      progress.set(
        generation.jobId,
        latest.current.toast.showProgress(
          'Generando tu examen… Puedes seguir usando TutorIA.',
          `/cursos/${generation.courseId}/examenes`,
          'Ver exámenes',
        ),
      )
    }
    const unsubscribe = subscribeExamGenerations((event) => {
      if (event.type === 'started' || event.type === 'background') {
        showProgress(event.generation)
        return
      }
      const { jobId, courseId, background } = event.generation
      const id = progress.get(jobId)
      if (id !== undefined) latest.current.toast.dismiss(id)
      progress.delete(jobId)
      if (!background) return
      if (event.type === 'succeeded') {
        latest.current.toast.showAction('Tu examen está listo.', 'Abrir examen', () =>
          latest.current.navigate(`/cursos/${courseId}/examen/${event.examId}`),
        )
      } else if (event.type === 'failed') {
        latest.current.toast.showError(event.message)
      }
    })
    resumeExamGenerations()
    return () => {
      unsubscribe()
      progress.forEach((id) => latest.current.toast.dismiss(id))
    }
  }, [])

  return null
}
