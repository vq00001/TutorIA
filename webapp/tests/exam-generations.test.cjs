const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const plain = (value) => JSON.parse(JSON.stringify(value))

const sourcePath = path.resolve(__dirname, '../src/services/examGenerations.ts')
const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: sourcePath,
}).outputText

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => Object.fromEntries(data),
  }
}

// Cada test carga un módulo nuevo: el seguimiento vive en variables de módulo.
function loadTracker(storage = memoryStorage()) {
  const exports = {}
  runInNewContext(compiled, {
    exports,
    Error,
    globalThis: { localStorage: storage },
    require(name) {
      if (name === './examsApi') return { waitForExamGeneration: () => Promise.reject(new Error('sin red')) }
      throw new Error(`Importación no prevista: ${name}`)
    },
  })
  const events = []
  exports.subscribeExamGenerations((event) => events.push(JSON.parse(JSON.stringify(event))))
  return { tracker: exports, storage, events }
}

function deferred() {
  let resolve, reject
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

const generation = (changes = {}) => ({
  courseId: 'curso-1',
  generationId: 'gen-1',
  jobId: 'job-1',
  requestedAt: Date.now(),
  background: false,
  ...changes,
})

test('guarda la generación mientras corre y la retira al terminar', async () => {
  const { tracker, events } = loadTracker()
  const pending = deferred()
  const wait = () => pending.promise
  const tracked = tracker.trackExamGeneration(generation(), wait)
  assert.equal(tracker.trackExamGeneration(generation(), wait), tracked)
  assert.deepEqual(plain(tracker.pendingExamGenerations('curso-1').map((item) => item.jobId)), ['job-1'])
  assert.deepEqual(plain(tracker.pendingExamGenerations('otro')), [])

  pending.resolve({ examId: 'exam-1' })
  assert.equal((await tracked).examId, 'exam-1')
  assert.deepEqual(plain(tracker.pendingExamGenerations()), [])
  assert.deepEqual(events.map((event) => event.type), ['started', 'succeeded'])
  assert.equal(events[1].examId, 'exam-1')
})

test('al pasar a segundo plano el resultado se marca para avisarlo con toast', async () => {
  const { tracker, events } = loadTracker()
  const pending = deferred()
  const tracked = tracker.trackExamGeneration(generation(), () => pending.promise)
  tracker.sendExamGenerationToBackground('job-1')
  tracker.sendExamGenerationToBackground('job-1')
  pending.reject(new Error('El modelo no respondió'))
  await assert.rejects(tracked, /no respondió/)
  assert.deepEqual(events.map((event) => event.type), ['started', 'background', 'failed'])
  assert.equal(events[2].generation.background, true)
  assert.equal(events[2].message, 'El modelo no respondió')
})

test('retoma tras recargar las generaciones vigentes y descarta las vencidas', async () => {
  const stored = [
    generation({ jobId: 'vigente' }),
    generation({ jobId: 'vencida', requestedAt: Date.now() - 16 * 60 * 1000 }),
    { jobId: 'incompleta' },
  ]
  const storage = memoryStorage({ 'tutoria-exam-generations': JSON.stringify(stored) })
  const { tracker, events } = loadTracker(storage)
  const calls = []
  tracker.resumeExamGenerations((courseId, request) => {
    calls.push(request.jobId)
    return Promise.resolve({ examId: 'exam-9' })
  })
  assert.deepEqual(calls, ['vigente'])
  assert.equal(events[0].generation.background, true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(events.map((event) => event.type), ['started', 'succeeded'])
  assert.equal(storage.dump()['tutoria-exam-generations'], undefined)
})
