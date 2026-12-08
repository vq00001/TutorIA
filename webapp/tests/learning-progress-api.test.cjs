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
