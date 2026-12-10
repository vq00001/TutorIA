const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sourceRoot = path.resolve(__dirname, '../src')

function loadTypeScript(filename, requireModule = () => ({})) {
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  })
  const loaded = { exports: {} }
  runInNewContext(compiled.outputText, {
    module: loaded,
    exports: loaded.exports,
    require: requireModule,
  }, { filename })
  return loaded.exports
}

test('consulta dominio y exámenes reales usando el curso codificado', async () => {
  const dataModule = loadTypeScript(path.join(sourceRoot, 'features/progress/progressData.ts'))
  const calls = []
  const mastery = [{ conceptId: 'concept-1', label: 'Álgebra', evidenceCount: 1, score: 0.67, level: 'developing' }]
  const recentExams = [{ id: 'attempt-1', examId: 'exam-1', title: 'Control', completedAt: '2026-11-07T10:00:00Z', score: 80, conceptsEvaluated: 1, conceptIds: ['concept-1'] }]
  const apiModule = loadTypeScript(
    path.join(sourceRoot, 'services/learningProgressApi.ts'),
    (specifier) => {
      if (specifier === '../features/progress/progressData') return dataModule
      if (specifier === './authApi') return {
        authorizedFetch: async (url) => {
          calls.push(url)
          const data = url.endsWith('/progress') ? mastery : recentExams
          return { ok: true, json: async () => ({ data }) }
        },
      }
      if (specifier === './utils') return { responseError: async () => 'Error de API' }
      throw new Error('Módulo inesperado: ' + specifier)
    },
  )
  const graph = { nodes: [{ key: 'concept-1', attributes: { label: 'Álgebra' } }], edges: [] }

  const result = await apiModule.loadCourseProgress('course/1', graph)

  assert.deepEqual(calls, [
    '/api/v1/courses/course%2F1/progress',
    '/api/v1/courses/course%2F1/progress/recent-exams?limit=10',
  ])
  assert.equal(result.concepts[0].level, 'developing')
  assert.equal(result.recentExams[0].title, 'Control')
})

function loadApi(handler) {
  const dataModule = loadTypeScript(path.join(sourceRoot, 'features/progress/progressData.ts'))
  const calls = []
  const apiModule = loadTypeScript(
    path.join(sourceRoot, 'services/learningProgressApi.ts'),
    (specifier) => {
      if (specifier === '../features/progress/progressData') return dataModule
      if (specifier === './authApi') return {
        authorizedFetch: async (url) => {
          calls.push(url)
          return { ok: true, json: async () => ({ data: handler(url) }) }
        },
      }
      if (specifier === './utils') return { responseError: async () => 'Error de API' }
      throw new Error('Módulo inesperado: ' + specifier)
    },
  )
  return { apiModule, calls }
}

const masteryRow = {
  conceptId: 'concept-1', label: 'Álgebra', evidenceCount: 3, retiredEvidenceCount: 1,
  evidenceExamCount: 2, score: 0.67, level: 'developing',
}
const recentRow = (changes) => ({
  id: 'attempt-1', examId: 'exam-1', title: 'Control', status: 'graded',
  completedAt: '2026-11-07T10:00:00Z', score: 80, countsForMastery: true,
  conceptsEvaluated: 1, conceptIds: ['concept-1'], ...changes,
})
const graph = { nodes: [{ key: 'concept-1', attributes: { label: 'Álgebra' } }], edges: [] }

test('conserva la evidencia de retirados y los intentos pendientes de autoevaluar', async () => {
  const { apiModule } = loadApi((url) =>
    url.endsWith('/progress')
      ? [masteryRow]
      : [recentRow({ id: 'attempt-2', status: 'needs_review', score: null }), recentRow({ countsForMastery: false })],
  )
  const result = await apiModule.loadCourseProgress('c', graph)
  const [concept] = result.concepts
  assert.equal(concept.retiredEvidenceCount, 1)
  assert.equal(concept.evidenceExamCount, 2)
  const [pending, retry] = result.recentExams
  assert.equal(pending.status, 'needs_review')
  assert.equal(pending.score, null)
  assert.equal(retry.countsForMastery, false)
  assert.equal(retry.examId, 'exam-1')
})

test('un intento con puntaje fuera de rango se omite sin ocultar el resto', async () => {
  const { apiModule } = loadApi((url) =>
    url.endsWith('/progress') ? [masteryRow] : [recentRow({ score: 150 }), recentRow({ id: 'attempt-2' })],
  )
  const result = await apiModule.loadCourseProgress('c', graph)
  assert.equal(result.recentExams.length, 1)
  assert.equal(result.skipped, 1)
})

test('conserva un intento calificado sin puntaje por omitir la autoevaluación', async () => {
  const { apiModule } = loadApi((url) =>
    url.endsWith('/progress') ? [masteryRow] : [recentRow({ score: null, countsForMastery: false })],
  )
  const result = await apiModule.loadCourseProgress('c', graph)
  assert.equal(result.recentExams.length, 1)
  assert.equal(result.recentExams[0].score, null)
})

test('consulta el desempeño por concepto con su ruta codificada', async () => {
  const evidence = [{ attemptId: 'a', examId: 'e', examTitle: 'Control', attemptNo: 1, submittedAt: '2026-11-07T10:00:00Z', correct: 1, total: 2, countsForMastery: true }]
  const { apiModule, calls } = loadApi(() => evidence)
  const result = await apiModule.loadConceptEvidence('c/1', 'concept 1')
  assert.equal(result.length, 1)
  assert.deepEqual(calls, ['/api/v1/courses/c%2F1/progress/concepts/concept%201/evidence?limit=10'])
})

test('marca evidencia baja con pocas respuestas o un solo examen', () => {
  const dataModule = loadTypeScript(path.join(sourceRoot, 'features/progress/progressData.ts'))
  const concept = (changes) => ({ level: 'developing', evidenceCount: 5, evidenceExamCount: 2, ...changes })
  assert.equal(dataModule.hasLowEvidence(concept({})), false)
  assert.equal(dataModule.hasLowEvidence(concept({ evidenceCount: 2 })), true)
  assert.equal(dataModule.hasLowEvidence(concept({ evidenceExamCount: 1 })), true)
  assert.equal(dataModule.hasLowEvidence(concept({ evidenceExamCount: 0 })), false)
  assert.equal(dataModule.hasLowEvidence(concept({ level: 'unknown', evidenceCount: 0 })), false)
})

test('si fallan los exámenes recientes, el mapa se muestra igual', async () => {
  const dataModule = loadTypeScript(path.join(sourceRoot, 'features/progress/progressData.ts'))
  const apiModule = loadTypeScript(
    path.join(sourceRoot, 'services/learningProgressApi.ts'),
    (specifier) => {
      if (specifier === '../features/progress/progressData') return dataModule
      if (specifier === './authApi') return {
        authorizedFetch: async (url) => url.endsWith('/progress')
          ? { ok: true, json: async () => ({ data: [masteryRow] }) }
          : { ok: false, status: 500 },
      }
      if (specifier === './utils') return { responseError: async (_response, fallback) => fallback }
      throw new Error('Módulo inesperado: ' + specifier)
    },
  )
  const result = await apiModule.loadCourseProgress('c', graph)
  assert.equal(result.concepts.length, 1)
  assert.equal(result.recentExams.length, 0)
  assert.match(result.recentExamsError, /exámenes recientes/)
})
