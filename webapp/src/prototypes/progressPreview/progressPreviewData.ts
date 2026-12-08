import { parseProgressViewData } from '../../features/progress/progressData'
export { buildProgressViewData, getRecentExamsForConcept, parseProgressViewData, summarizeProgress, type ApiConceptMastery, type ApiRecentExam, type ConceptProgress, type MasteryLevel, type ProgressViewData } from '../../features/progress/progressData'

export const previewProgressData = parseProgressViewData({
  concepts: [
    { id: 'functions', label: 'Funciones y gráficas', parentId: null, score: 0.91, evidenceCount: 3, level: 'mastered' },
    { id: 'limits', label: 'Límites', parentId: 'functions', score: 0.83, evidenceCount: 3, level: 'mastered' },
    { id: 'continuity', label: 'Continuidad', parentId: 'limits', score: 0.72, evidenceCount: 2, level: 'developing' },
    { id: 'derivatives', label: 'Derivadas', parentId: 'functions', score: 0.86, evidenceCount: 3, level: 'mastered' },
    { id: 'chain-rule', label: 'Regla de la cadena para funciones compuestas', parentId: 'derivatives', score: 0.42, evidenceCount: 2, level: 'reinforce' },
    { id: 'applications', label: 'Aplicaciones de la derivada en problemas de optimización y análisis de funciones', parentId: 'derivatives', score: 0.5, evidenceCount: 0, level: 'unknown' },
  ],
  recentExams: [
    { id: 'exam-1', title: 'Práctica: derivadas', completedAt: '2026-11-12T12:00:00-03:00', score: 74, conceptsEvaluated: 4, conceptIds: ['functions', 'continuity', 'derivatives', 'chain-rule'] },
    { id: 'exam-2', title: 'Control de límites', completedAt: '2026-11-04T12:00:00-03:00', score: 86, conceptsEvaluated: 3, conceptIds: ['functions', 'limits', 'continuity'] },
    { id: 'exam-3', title: 'Funciones básicas', completedAt: '2026-10-28T12:00:00-03:00', score: 91, conceptsEvaluated: 2, conceptIds: ['functions', 'derivatives'] },
  ],
})
