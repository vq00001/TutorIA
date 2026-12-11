const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/services/examsApi.ts')
// Los valores creados dentro del contexto vm tienen otros prototipos.
const plain = (value) => JSON.parse(JSON.stringify(value))

/** Carga examsApi con un fetch simulado que responde según método y URL. */
function loadExamsApi(handler) {
  const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: sourcePath,
  })
  const calls = []
  const loaded = { exports: {} }
  runInNewContext(compiled.outputText, {
    module: loaded,
    exports: loaded.exports,
    window: { setTimeout: (resolve) => { resolve(); return 0 }, clearTimeout: () => {} },
    Date,
    require(specifier) {
      if (specifier === '../services/authApi') {
        return {
          authorizedFetch: async (url, init = {}) => {
            const call = { url, method: init.method ?? 'GET', headers: init.headers, body: init.body }
            calls.push(call)
            const [status, body] = handler(call)
            return { ok: status < 400, status, json: async () => body }
          },
        }
      }
      throw new Error('Módulo inesperado: ' + specifier)
    },
  }, { filename: sourcePath })
  return { api: loaded.exports, calls }
}

const summary = (overrides = {}) => ({
  id: 'exam-1',
  generationId: 'gen-1',
  title: 'Práctica: Derivadas',
  kind: 'practice',
  status: 'ready',
  durationSeconds: 1800,
  publishedAt: '2026-12-09T10:00:00Z',
  questionCount: 2,
  lastAttempt: null,
  ...overrides,
})

test('genera por conceptos, espera el trabajo y devuelve el examen sin iniciar intento', async () => {
  const states = ['queued', 'running', 'succeeded']
  const { api, calls } = loadExamsApi(({ url, method }) => {
    if (method === 'POST') return [202, { data: { generationId: 'gen-1', jobId: 'job/1' } }]
    if (url.includes('/jobs/')) return [200, { data: { state: states.shift() } }]
    return [200, { data: [summary({ id: 'otro', generationId: 'gen-0' }), summary()] }]
  })

  const result = await api.generatePersonalExam(
    'course/1',
    {
      conceptIds: ['c-1', 'c-2'],
      questionCount: 5,
      kind: 'diagnostic',
      difficulty: 'hard',
      durationMinutes: 45,
      formats: ['alternatives', 'true-false'],
    },
    { idempotencyKey: 'clave-estable' },
  )

  assert.deepEqual(plain(result), { examId: 'exam-1' })
  const [request] = calls
  assert.equal(request.url, '/api/v1/courses/course%2F1/exams')
  assert.equal(request.headers['Idempotency-Key'], 'clave-estable')
  assert.deepEqual(JSON.parse(request.body), {
    conceptIds: ['c-1', 'c-2'],
    questionCount: 5,
    kind: 'diagnostic',
    difficulty: 'hard',
    durationMinutes: 45,
    questionTypes: ['alternatives', 'true-false'],
  })
  assert.equal(calls.filter((call) => call.url.endsWith('/jobs/job%2F1')).length, 3)
  assert.ok(calls.every((call) => !call.url.includes('/attempts')), 'No debe iniciar intentos')
})

test('un trabajo fallido se informa sin buscar el examen', async () => {
  const { api, calls } = loadExamsApi(({ method }) =>
    method === 'POST'
      ? [202, { data: { generationId: 'gen-1', jobId: 'job-1' } }]
      : [200, { data: { state: 'failed' } }],
  )
  await assert.rejects(
    api.generatePersonalExam('c', { conceptIds: ['x'], questionCount: 1, kind: 'practice', difficulty: 'easy', durationMinutes: 10, formats: ['multiple'] }, { idempotencyKey: 'k' }),
    /No se pudo generar el examen/,
  )
  assert.equal(calls.length, 2)
})

test('un fallo con código explica la causa al estudiante', async () => {
  const { api } = loadExamsApi(({ method }) =>
    method === 'POST'
      ? [202, { data: { generationId: 'gen-1', jobId: 'job-1' } }]
      : [200, { data: { state: 'failed', errorCode: 'EXAM_INVALID_RESPONSE' } }],
  )
  await assert.rejects(
    api.generatePersonalExam('c', { conceptIds: ['x'], questionCount: 1, kind: 'practice', difficulty: 'easy', durationMinutes: 10, formats: ['multiple'] }, { idempotencyKey: 'k' }),
    /no logró escribir preguntas válidas/,
  )
  assert.match(api.generationErrorMessage('DESCONOCIDO'), /No se pudo generar el examen/)
})

test('los errores conservan el código de la API', async () => {
  const { api } = loadExamsApi(() => [409, { error: 'ATTEMPT_EXPIRED', message: 'El plazo del intento venció.' }])
  await assert.rejects(api.submitExam('c', 'e', 'a', { q: ['o'] }), (error) => {
    assert.equal(error.name, 'ExamApiError')
    assert.equal(error.code, 'ATTEMPT_EXPIRED')
    assert.equal(error.status, 409)
    assert.equal(error.message, 'El plazo del intento venció.')
    return true
  })
})

test('mapea preguntas, opciones ordenadas, entregas y revisión', async () => {
  const option = (id, position) => ({ id, position, text: id.toUpperCase() })
  const { api, calls } = loadExamsApi(({ url }) => {
    if (url.endsWith('/review')) {
      return [200, { data: {
        id: 'a', examId: 'e', attemptNo: 1, status: 'graded', scorePercent: 66.67,
        questions: [{
          questionId: 'q1', position: 1, kind: 'true_false', prompt: '¿?', maxPoints: 1,
          conceptId: 'c', conceptLabel: 'Límites', options: [option('f', 2), option('v', 1)],
          correctOptionIds: ['v'], explanation: 'Porque sí.', expectedAnswer: null, rubric: null,
          sources: [{ documentId: 'd', title: 'Apuntes' }], answer: { answerId: 'r', questionId: 'q1' },
        }],
      } }]
    }
    if (url.includes('/submissions')) return [200, { data: { id: 'a', status: 'graded', answers: [] } }]
    return [200, { data: { ...summary(), questions: [
      { id: 'q2', position: 2, kind: 'development', prompt: 'Explica', maxPoints: 2, conceptId: null, conceptLabel: null, options: [] },
      { id: 'q1', position: 1, kind: 'multiple', prompt: 'Elige', maxPoints: 1, conceptId: 'c', conceptLabel: 'Límites', options: [option('b', 2), option('a', 1)] },
    ] } }]
  })

  const exam = await api.loadExamDefinition('c', 'e')
  assert.deepEqual(plain(exam.questions.map((q) => [q.id, q.type, q.topic])), [
    ['q1', 'multiple', 'Límites'],
    ['q2', 'development', null],
  ])
  assert.deepEqual(plain(exam.questions[0].options.map((o) => o.id)), ['a', 'b'])

  await api.submitExam('c', 'e', 'a', { q1: ['a', 'b'], q2: 'Mi texto' })
  const submission = calls.find((call) => call.url.endsWith('/attempts/a/submissions'))
  assert.deepEqual(JSON.parse(submission.body).answers, [
    { questionId: 'q1', selectedOptionIds: ['a', 'b'], textAnswer: null },
    { questionId: 'q2', selectedOptionIds: [], textAnswer: 'Mi texto' },
  ])

  const review = await api.loadAttemptReview('c', 'e', 'a')
  const [question] = review.questions
  assert.equal(question.type, 'true-false')
  assert.equal(question.topic, 'Límites')
  assert.deepEqual(plain(question.options.map((o) => o.id)), ['v', 'f'])
  assert.equal(review.scorePercent, 66.67)
})
