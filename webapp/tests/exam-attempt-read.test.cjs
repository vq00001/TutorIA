const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

const source = path.resolve(__dirname, '../src/services/examsApi.ts')
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText

function loadService(authorizedFetch) {
  const exports = {}
  runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === '../services/authApi') return { authorizedFetch }
      if (name === '../services/utils') {
        return { responseError: async (_response, fallback) => fallback }
      }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return exports
}

const attempt = {
  id: 'attempt-1',
  examId: 'exam-1',
  attemptNo: 2,
  status: 'in_progress',
  startedAt: '2026-12-09T10:00:00Z',
  deadlineAt: '2026-12-09T10:30:00Z',
  submittedAt: null,
  gradedAt: null,
  scorePercent: null,
  answers: [{
    answerId: 'answer-1',
    questionId: 'question-1',
    selectedOptionIds: ['option-2'],
    textAnswer: null,
    points: null,
    feedback: null,
    gradeStatus: 'pending',
    gradeMethod: null,
  }],
}

test('consulta intento con GET y conserva los datos del contrato', async () => {
  const calls = []
  const api = loadService(async (url, options) => {
    calls.push({ url, options })
    return Response.json({ data: attempt })
  })

  const result = await api.loadExamAttempt('course/a', 'exam-1', 'attempt-1')

  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/v1/courses/course%2Fa/exams/exam-1/attempts/attempt-1',
  ])
  // GET por defecto: solo se pasa la señal opcional de cancelación.
  assert.equal(calls[0].options?.method, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), attempt)
})

test('propaga error HTTP al consultar un intento inexistente', async () => {
  const api = loadService(async () => new Response('{}', { status: 404 }))

  await assert.rejects(
    api.loadExamAttempt('course-1', 'exam-1', 'missing'),
    { message: /^No se pudo cargar el intento\./, status: 404 },
  )
})
