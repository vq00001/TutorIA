import type { GraphologyExport, GraphologyNodeExport } from '../../types'

export type MasteryLevel = 'unknown' | 'reinforce' | 'developing' | 'mastered'
export interface ConceptProgress { id: string; label: string; parentId: string | null; score: number; evidenceCount: number; level: MasteryLevel; description?: string }
export interface RecentExamResult { id: string; title: string; completedAt: string; score: number; conceptsEvaluated: number; conceptIds: string[] }
export interface ProgressViewData { concepts: ConceptProgress[]; recentExams: RecentExamResult[] }
export interface ProgressSummary { total: number; evaluated: number; mastered: number; reinforce: number }
export interface ApiConceptMastery { conceptId: string; label: string; evidenceCount: number; score: number; level: string }
export interface ApiRecentExam { id: string; examId: string; title: string; completedAt: string; score: number; conceptsEvaluated: number; conceptIds: string[] }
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
/** Valida y normaliza los datos locales que alimentan esta vista de previsualización. */
export function parseProgressViewData(input: unknown): ProgressViewData {
  if (!isRecord(input) || !Array.isArray(input.concepts) || !Array.isArray(input.recentExams)) throw new Error('Formato de progreso inválido')
  if (input.concepts.length > 500 || input.recentExams.length > 50) throw new Error('La vista excede el máximo de registros permitido')
  const ids = new Set<string>()
  const concepts = input.concepts.map((item, index): ConceptProgress => {
    if (!isRecord(item)) throw new Error('Concepto inválido en la posición ' + index)
    const id = validText(item.id, 'concept.id', 100)
    const label = validText(item.label, 'concept.label')
    const parentId = item.parentId === null ? null : validText(item.parentId, 'concept.parentId', 100)
    const score = boundedNumber(item.score, 'concept.score', 0, 1)
    const evidenceCount = nonNegativeInteger(item.evidenceCount, 'concept.evidenceCount')
    const description = item.description === undefined ? '' : item.description
    if (typeof description !== 'string' || description.length > 2000) throw new Error('Dato inválido: concept.description')
    if (typeof item.level !== 'string' || !levels.has(item.level as MasteryLevel)) throw new Error('Nivel de dominio inválido')
    const level = item.level as MasteryLevel
    if ((level === 'unknown' && evidenceCount !== 0) || (level !== 'unknown' && evidenceCount === 0)) throw new Error('Evidencia incompatible con el nivel de dominio')
    if (ids.has(id)) throw new Error('Identificador de concepto duplicado')
    ids.add(id)
    return { id, label, parentId, score, evidenceCount, level, description: description.trim() }
  })
  const conceptsById = new Map(concepts.map((concept) => [concept.id, concept]))
  concepts.forEach((concept) => {
    if (concept.parentId !== null && !conceptsById.has(concept.parentId)) throw new Error('El concepto padre no existe')
    if (concept.parentId === concept.id) throw new Error('El concepto no puede depender de sí mismo')
  })
  const visited = new Set<string>()
  const visiting = new Set<string>()
  function visit(id: string): void {
    if (visiting.has(id)) throw new Error('El mapa contiene una dependencia circular')
    if (visited.has(id)) return
    visiting.add(id)
    const parentId = conceptsById.get(id)?.parentId
    if (parentId) visit(parentId)
    visiting.delete(id)
    visited.add(id)
  }
  concepts.forEach((concept) => visit(concept.id))
  const examIds = new Set<string>()
  const recentExams = input.recentExams.map((item, index): RecentExamResult => {
    if (!isRecord(item)) throw new Error('Evaluación inválida en la posición ' + index)
    const id = validText(item.id, 'exam.id', 100)
    const title = validText(item.title, 'exam.title')
    const completedAt = validText(item.completedAt, 'exam.completedAt', 40)
    if (!Number.isFinite(Date.parse(completedAt))) throw new Error('Fecha de evaluación inválida')
    const score = boundedNumber(item.score, 'exam.score', 0, 100)
    const conceptsEvaluated = nonNegativeInteger(item.conceptsEvaluated, 'exam.conceptsEvaluated')
    if (!Array.isArray(item.conceptIds) || item.conceptIds.length > concepts.length) throw new Error('Conceptos de evaluación inválidos')
    const relatedConceptIds = item.conceptIds.map((conceptId) => validText(conceptId, 'exam.conceptIds', 100))
    if (relatedConceptIds.length !== conceptsEvaluated) throw new Error('El conteo de conceptos evaluados no coincide')
    if (new Set(relatedConceptIds).size !== relatedConceptIds.length) throw new Error('Concepto repetido en la evaluación')
    if (relatedConceptIds.some((conceptId) => !ids.has(conceptId))) throw new Error('La evaluación referencia un concepto inexistente')
    if (examIds.has(id)) throw new Error('Identificador de evaluación duplicado')
    examIds.add(id)
    return { id, title, completedAt, score, conceptsEvaluated, conceptIds: relatedConceptIds }
  })
  return { concepts, recentExams }
}
export function summarizeProgress(concepts: ConceptProgress[]): ProgressSummary {
  return {
    total: concepts.length,
    evaluated: concepts.filter((concept) => concept.level !== 'unknown').length,
    mastered: concepts.filter((concept) => concept.level === 'mastered').length,
    reinforce: concepts.filter((concept) => concept.level === 'reinforce').length,
  }
}
export function getRecentExamsForConcept(exams: RecentExamResult[], conceptId: string): RecentExamResult[] {
  return exams
    .filter((exam) => exam.conceptIds.includes(conceptId))
    .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt))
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
        parentId: null,
        score: item.score,
        evidenceCount: item.evidenceCount,
        level: item.level,
      }
    }),
    recentExams,
  })
}

