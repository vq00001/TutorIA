const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/features/exams/examSession.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

function loadSession() {
  const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: sourcePath,
  })
  const loaded = { exports: {} }
  runInNewContext(compiled.outputText, { module: loaded, exports: loaded.exports, Date }, {
    filename: sourcePath,
  })
  return loaded.exports
}

function memoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  }
}

test('el borrador se guarda por intento y descarta preguntas ajenas', () => {
  const session = loadSession()
  const storage = memoryStorage()
  session.saveDraft(storage, 'intento-1', {
    answers: { q1: ['a'], q2: 'texto', ajena: ['x'] },
    flagged: ['q2', 'ajena'],
  })

  assert.equal(session.draftKey('intento-1'), 'exam-draft:attempt:intento-1')
  assert.deepEqual(plain(session.loadDraft(storage, 'intento-1', ['q1', 'q2'])), {
    answers: { q1: ['a'], q2: 'texto' },
    flagged: ['q2'],
  })
  // Otro intento del mismo examen empieza en blanco.
  assert.deepEqual(plain(session.loadDraft(storage, 'intento-2', ['q1', 'q2'])), {
    answers: {},
    flagged: [],
  })

  session.clearDraft(storage, 'intento-1')
  assert.equal(storage.items.size, 0)
})

test('un borrador corrupto o con tipos inválidos no rompe la rendición', () => {
  const session = loadSession()
  const storage = memoryStorage({
    'exam-draft:attempt:roto': '{no es json',
    'exam-draft:attempt:raro': JSON.stringify({ answers: { q1: 3, q2: [1, 'b'] }, flagged: 'q1' }),
  })
  assert.deepEqual(plain(session.loadDraft(storage, 'roto', ['q1'])), { answers: {}, flagged: [] })
  assert.equal(storage.items.has('exam-draft:attempt:roto'), false)
  assert.deepEqual(plain(session.loadDraft(storage, 'raro', ['q1', 'q2'])), { answers: {}, flagged: [] })
})

test('calcula y formatea el tiempo restante sin valores negativos', () => {
  const session = loadSession()
  const now = Date.parse('2026-12-09T10:00:00Z')
  assert.equal(session.remainingSeconds('2026-12-09T10:30:00Z', now), 1800)
  assert.equal(session.remainingSeconds('2026-12-09T09:59:00Z', now), 0)
  assert.equal(session.remainingSeconds('no es fecha', now), 0)
  assert.equal(session.formatRemaining(1800), '30:00')
  assert.equal(session.formatRemaining(65), '01:05')
  assert.equal(session.formatRemaining(3725), '1:02:05')
})

test('selección única reemplaza y múltiple alterna; respuestas vacías no cuentan', () => {
  const session = loadSession()
  assert.deepEqual(plain(session.toggleOption(['a'], 'b', false)), ['b'])
  assert.deepEqual(plain(session.toggleOption(['a'], 'b', true)), ['a', 'b'])
  assert.deepEqual(plain(session.toggleOption(['a', 'b'], 'a', true)), ['b'])
  assert.deepEqual(plain(session.toggleOption('texto', 'a', true)), ['a'])
  assert.equal(session.isAnswered([]), false)
  assert.equal(session.isAnswered('   '), false)
  assert.equal(session.isAnswered(undefined), false)
  assert.equal(session.isAnswered(['a']), true)
  assert.equal(session.isAnswered('respuesta'), true)
})

test('quita rótulos "A)" del texto de las opciones sin dejarlas vacías', () => {
  const { optionText, optionLetter } = loadSession()
  assert.equal(optionText('A) Derivada'), 'Derivada')
  assert.equal(optionText('(b) Integral'), 'Integral')
  assert.equal(optionText('  c)Límite'), 'Límite')
  assert.equal(optionText('Ley 19.300, artículo 11'), 'Ley 19.300, artículo 11')
  assert.equal(optionText('A)'), 'A)')
  assert.equal(optionLetter(0) + optionLetter(3), 'AD')
})

test('formatea la duración del intento', () => {
  const { formatDuration } = loadSession()
  assert.equal(formatDuration('2026-01-01T10:00:00Z', '2026-01-01T10:12:05Z'), '12 min 5 s')
  assert.equal(formatDuration('2026-01-01T10:00:00Z', '2026-01-01T10:00:40Z'), '40 s')
  assert.equal(formatDuration('2026-01-01T10:00:00Z', '2026-01-01T11:30:00Z'), '1 h 30 min')
  assert.equal(formatDuration('2026-01-01T10:00:00Z', null), null)
})
