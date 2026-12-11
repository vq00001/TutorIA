import type { GraphologyExport, GraphologyNodeExport } from '../../types'

export type MasteryLevel = 'unknown' | 'reinforce' | 'developing' | 'mastered'
export interface ConceptProgress {
  id: string
  label: string
  score: number
  evidenceCount: number
  /** Evidencia de exámenes retirados: cuenta para el dominio, pero ya no se puede revisar. */
  retiredEvidenceCount: number
  /** Exámenes distintos de los que proviene la evidencia. */
  evidenceExamCount: number
  level: MasteryLevel
  description?: string
}
export type RecentExamStatus = 'graded' | 'needs_review'
export interface RecentExamResult {
  id: string
  examId: string
  title: string
  status: RecentExamStatus
  completedAt: string
  /** Nulo mientras falte autoevaluar el desarrollo. */
  score: number | null
  /** Falso en reintentos: no modifican el dominio. */
  countsForMastery: boolean
  conceptsEvaluated: number
  conceptIds: string[]
}
export interface ProgressViewData {
  concepts: ConceptProgress[]
  recentExams: RecentExamResult[]
  /** Registros descartados por venir incompletos o inválidos. */
  skipped: number
  /** Presente si los exámenes recientes no se pudieron cargar; el resto de la vista sigue. */
  recentExamsError?: string
}
export interface ProgressSummary {
  total: number
  evaluated: number
  mastered: number
  developing: number
  reinforce: number
  unknown: number
  /** Conceptos evaluados cuyo nivel aún depende de muy poca evidencia. */
  lowEvidence: number
  /** Métrica del curso: conceptos dominados sobre el total, en porcentaje entero. */
  masteredPercent: number
}
export interface ApiConceptMastery { conceptId: string; label: string; evidenceCount: number; retiredEvidenceCount: number; evidenceExamCount: number; score: number; level: string }
export interface ApiRecentExam { id: string; examId: string; title: string; status: RecentExamStatus; completedAt: string; score: number | null; countsForMastery: boolean; conceptsEvaluated: number; conceptIds: string[] }
/** Desempeño en un concepto dentro de un intento entregado. */
export interface ConceptEvidence { attemptId: string; examId: string; examTitle: string; attemptNo: number; submittedAt: string; correct: number; total: number; countsForMastery: boolean }
const levels = new Set<MasteryLevel>(['unknown', 'reinforce', 'developing', 'mastered'])
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function validText(value: unknown, field: string, maxLength = 255): string {
  if (typeof value !== 'string') throw new Error('Dato inválido: ' + field)
  const normalized = value.trim()
  if (!normalized || normalized.length > maxLength) throw new Error('Dato inválido: ' + field)
  return normalized
}
function boundedNumber(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('Dato inválido: ' + field)
  return value
}
function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error('Dato inválido: ' + field)
  return value
}
const MAX_CONCEPTS = 2000
const MAX_RECENT_EXAMS = 100
const MAX_DESCRIPTION = 2000

const optionalCount = (value: unknown, field: string) =>
  value === undefined ? 0 : nonNegativeInteger(value, field)

function parseConcept(item: unknown): ConceptProgress {
  if (!isRecord(item)) throw new Error('Concepto inválido')
  const evidenceCount = nonNegativeInteger(item.evidenceCount, 'concept.evidenceCount')
  if (typeof item.level !== 'string' || !levels.has(item.level as MasteryLevel)) throw new Error('Nivel de dominio inválido')
  const level = item.level as MasteryLevel
  if ((level === 'unknown') !== (evidenceCount === 0)) throw new Error('Evidencia incompatible con el nivel de dominio')
  const description = typeof item.description === 'string' ? item.description.trim() : ''
  return {
    id: validText(item.id, 'concept.id', 100),
    label: validText(item.label, 'concept.label'),
    score: boundedNumber(item.score, 'concept.score', 0, 1),
    evidenceCount,
    retiredEvidenceCount: optionalCount(item.retiredEvidenceCount, 'concept.retiredEvidenceCount'),
    evidenceExamCount: optionalCount(item.evidenceExamCount, 'concept.evidenceExamCount'),
    level,
    // Una descripción larga se recorta en vez de descartar el concepto.
    description: description.length > MAX_DESCRIPTION ? description.slice(0, MAX_DESCRIPTION - 1).trimEnd() + '…' : description,
  }
}

function parseRecentExam(item: unknown, conceptIds: Set<string>): RecentExamResult {
  if (!isRecord(item)) throw new Error('Evaluación inválida')
  const id = validText(item.id, 'exam.id', 100)
  const completedAt = validText(item.completedAt, 'exam.completedAt', 40)
  if (!Number.isFinite(Date.parse(completedAt))) throw new Error('Fecha de evaluación inválida')
  const status = item.status === undefined ? 'graded' : item.status
  if (status !== 'graded' && status !== 'needs_review') throw new Error('Estado de evaluación inválido')
  // Sin puntaje: falta autoevaluar, o se omitió la autoevaluación y todo era desarrollo.
  const score = item.score === null ? null : boundedNumber(item.score, 'exam.score', 0, 100)
  if (!Array.isArray(item.conceptIds)) throw new Error('Conceptos de evaluación inválidos')
  // Los conceptos desconocidos o repetidos se omiten; el conteo se recalcula.
  const related = [...new Set(item.conceptIds.filter((value): value is string => typeof value === 'string' && conceptIds.has(value)))]
  return {
    id,
    examId: item.examId === undefined ? id : validText(item.examId, 'exam.examId', 100),
    title: validText(item.title, 'exam.title'),
    status,
    completedAt,
    score,
    countsForMastery: item.countsForMastery === undefined ? true : item.countsForMastery === true,
    conceptsEvaluated: related.length,
    conceptIds: related,
  }
}

/**
 * Valida y normaliza los datos de progreso. Un registro inválido se descarta y se
 * cuenta en `skipped` en lugar de impedir que se muestre el resto de la vista.
 */
export function parseProgressViewData(input: unknown): ProgressViewData {
  if (!isRecord(input) || !Array.isArray(input.concepts) || !Array.isArray(input.recentExams)) {
    throw new Error('No se pudo leer tu progreso: el servidor respondió con un formato inesperado.')
  }
  let skipped = Math.max(0, input.concepts.length - MAX_CONCEPTS) + Math.max(0, input.recentExams.length - MAX_RECENT_EXAMS)
  const concepts: ConceptProgress[] = []
  const ids = new Set<string>()
  for (const item of input.concepts.slice(0, MAX_CONCEPTS)) {
    try {
      const concept = parseConcept(item)
      if (ids.has(concept.id)) throw new Error('Identificador de concepto duplicado')
      ids.add(concept.id)
      concepts.push(concept)
    } catch {
      skipped += 1
    }
  }
  const recentExams: RecentExamResult[] = []
  const examIds = new Set<string>()
  for (const item of input.recentExams.slice(0, MAX_RECENT_EXAMS)) {
    try {
      const exam = parseRecentExam(item, ids)
      if (examIds.has(exam.id)) throw new Error('Identificador de evaluación duplicado')
      examIds.add(exam.id)
      recentExams.push(exam)
    } catch {
      skipped += 1
    }
  }
  return { concepts, recentExams, skipped }
}

/** Mínimo de respuestas para considerar estable el nivel de un concepto. */
export const MIN_STABLE_EVIDENCE = 3

/**
 * Evidencia baja: menos de MIN_STABLE_EVIDENCE respuestas o todas de un mismo examen.
 * Un evidenceExamCount de 0 significa que el dato no está disponible y no se considera.
 */
export function hasLowEvidence(concept: ConceptProgress): boolean {
  if (concept.level === 'unknown') return false
  return concept.evidenceCount < MIN_STABLE_EVIDENCE || concept.evidenceExamCount === 1
}

export function summarizeProgress(concepts: ConceptProgress[]): ProgressSummary {
  const count = (level: MasteryLevel) => concepts.filter((concept) => concept.level === level).length
  const total = concepts.length
  const mastered = count('mastered')
  return {
    total,
    evaluated: total - count('unknown'),
    mastered,
    developing: count('developing'),
    reinforce: count('reinforce'),
    unknown: count('unknown'),
    lowEvidence: concepts.filter(hasLowEvidence).length,
    masteredPercent: total ? Math.round((mastered / total) * 100) : 0,
  }
}
function graphNode(node: GraphologyExport['nodes'][number]): { id: string; attributes: Record<string, unknown> } {
  if (Array.isArray(node)) return { id: String(node[0]), attributes: node[1] ?? {} }
  const object = node as GraphologyNodeExport
  return { id: String(object.key), attributes: object.attributes ?? {} }
}

/** Adapta los contratos reales del grafo y del progreso al modelo de presentación. */
export function buildProgressViewData(
  mastery: ApiConceptMastery[],
  recentExams: ApiRecentExam[],
  graph: GraphologyExport,
): ProgressViewData {
  const nodesById = new Map(graph.nodes.map(graphNode).map((node) => [node.id, node.attributes]))
  return parseProgressViewData({
    concepts: mastery.map((item) => {
      const attributes = nodesById.get(item.conceptId) ?? {}
      return {
        id: item.conceptId,
        label: String(attributes.label ?? item.label),
        description: typeof attributes.description === 'string' ? attributes.description : '',
        score: item.score,
        evidenceCount: item.evidenceCount,
        retiredEvidenceCount: item.retiredEvidenceCount,
        evidenceExamCount: item.evidenceExamCount,
        level: item.level,
      }
    }),
    recentExams,
  })
}

