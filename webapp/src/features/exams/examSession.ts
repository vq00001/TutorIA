/** Lógica pura de la rendición: borrador local por intento, plazo y respuestas. */
import type { DraftAnswer, DraftAnswers } from '../../types/exams'

/** Segundos antes del plazo en que se entrega automáticamente. */
export const AUTO_SUBMIT_MARGIN_SECONDS = 5
/** Desde cuántos segundos restantes se destaca el temporizador. */
export const LOW_TIME_SECONDS = 60

export interface ExamDraft {
  answers: DraftAnswers
  flagged: string[]
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** El borrador pertenece a un intento: otro intento del mismo examen empieza en blanco. */
export const draftKey = (attemptId: string) => `exam-draft:attempt:${attemptId}`

const isDraftAnswer = (value: unknown): value is DraftAnswer =>
  typeof value === 'string' ||
  (Array.isArray(value) && value.every((item) => typeof item === 'string'))

export function loadDraft(storage: DraftStorage, attemptId: string, questionIds: string[]): ExamDraft {
  const empty: ExamDraft = { answers: {}, flagged: [] }
  const raw = storage.getItem(draftKey(attemptId))
  if (!raw) return empty
  try {
    const parsed = JSON.parse(raw) as { answers?: Record<string, unknown>; flagged?: unknown }
    const known = new Set(questionIds)
    const answers: DraftAnswers = {}
    for (const [questionId, answer] of Object.entries(parsed.answers ?? {})) {
      if (known.has(questionId) && isDraftAnswer(answer)) answers[questionId] = answer
    }
    const flagged = Array.isArray(parsed.flagged)
      ? parsed.flagged.filter((id): id is string => typeof id === 'string' && known.has(id))
      : []
    return { answers, flagged }
  } catch {
    storage.removeItem(draftKey(attemptId))
    return empty
  }
}

export function saveDraft(storage: DraftStorage, attemptId: string, draft: ExamDraft) {
  try {
    storage.setItem(draftKey(attemptId), JSON.stringify({ ...draft, savedAt: new Date().toISOString() }))
  } catch {
    // Sin espacio o almacenamiento bloqueado: la entrega sigue funcionando.
  }
}

export function clearDraft(storage: DraftStorage, attemptId: string) {
  storage.removeItem(draftKey(attemptId))
}

export const isAnswered = (answer: DraftAnswer | undefined) =>
  Array.isArray(answer) ? answer.length > 0 : Boolean(answer?.trim())

/** Segundos enteros que quedan hasta el plazo (nunca negativos). */
export function remainingSeconds(deadlineAt: string, now: number) {
  const deadline = Date.parse(deadlineAt)
  if (Number.isNaN(deadline)) return 0
  return Math.max(0, Math.floor((deadline - now) / 1000))
}

export function formatRemaining(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  const mmss = `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
  return hours ? `${hours}:${mmss}` : mmss
}

/** Selección siguiente de una pregunta de opciones. */
export function toggleOption(current: DraftAnswer | undefined, optionId: string, multiple: boolean) {
  const selected = Array.isArray(current) ? current : []
  if (!multiple) return [optionId]
  return selected.includes(optionId)
    ? selected.filter((item) => item !== optionId)
    : [...selected, optionId]
}

/** "A) ", "(b) " al inicio: la interfaz ya muestra la letra en un círculo. */
const OPTION_LABEL = /^\s*\(?[A-Za-z]\)\s*/

export function optionText(text: string): string {
  const stripped = text.replace(OPTION_LABEL, '')
  return stripped.trim() ? stripped : text
}

/** Letra que rotula la opción (A, B, C…). */
export const optionLetter = (index: number) => String.fromCharCode(65 + index)

/** Duración legible entre dos instantes ("12 min 5 s"); null si faltan datos. */
export function formatDuration(from: string, to: string | null): string | null {
  if (!to) return null
  const seconds = Math.round((Date.parse(to) - Date.parse(from)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
  return minutes ? `${minutes} min ${rest} s` : `${rest} s`
}
