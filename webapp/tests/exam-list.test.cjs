const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/features/exams/examList.ts')
const ids = (items) => JSON.parse(JSON.stringify(items.map((item) => item.id)))

function loadList() {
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

const attempt = (status, extra = {}) => ({ id: `a-${status}`, status, submittedAt: null, ...extra })
const exam = (id, availability, lastAttempt, publishedAt = '2026-12-01T00:00:00Z') => ({
  id,
  availability,
  lastAttempt,
  publishedAt,
})

test('deriva el estado desde la disponibilidad y el último intento', () => {
  const { examState } = loadList()
  assert.equal(examState(exam('1', 'ready', null)), 'available')
  assert.equal(examState(exam('1', 'ready', attempt('in_progress'))), 'in_progress')
  assert.equal(examState(exam('1', 'ready', attempt('expired'))), 'expired')
  assert.equal(examState(exam('1', 'ready', attempt('needs_review'))), 'needs_review')
  assert.equal(examState(exam('1', 'ready', attempt('graded'))), 'completed')
  assert.equal(examState(exam('1', 'invalidated', attempt('graded'))), 'retired')
  assert.equal(examState(exam('1', 'ready', attempt('invalidated'))), 'retired')
})

test('un examen calificado ya no aparece como pendiente', () => {
  const { examGroup, examState } = loadList()
  assert.equal(examGroup(examState(exam('1', 'ready', attempt('graded')))), 'completed')
  assert.equal(examGroup(examState(exam('1', 'ready', attempt('needs_review')))), 'pending')
  assert.equal(examGroup(examState(exam('1', 'invalidated', null))), 'retired')
})

test('agrupa y ordena por urgencia y fecha', () => {
  const { groupExams } = loadList()
  const groups = groupExams([
    exam('nuevo', 'ready', null, '2026-12-05T00:00:00Z'),
    exam('viejo', 'ready', null, '2026-12-01T00:00:00Z'),
    exam('abierto', 'ready', attempt('in_progress'), '2026-11-01T00:00:00Z'),
    exam('revisar', 'ready', attempt('needs_review')),
    exam('hecho-antes', 'ready', attempt('graded', { submittedAt: '2026-12-02T00:00:00Z' })),
    exam('hecho-despues', 'ready', attempt('graded', { submittedAt: '2026-12-04T00:00:00Z' })),
    exam('retirado', 'invalidated', null),
  ])
  assert.deepEqual(
    ids(groups.pending),
    ['abierto', 'revisar', 'nuevo', 'viejo'],
  )
  assert.deepEqual(
    ids(groups.completed),
    ['hecho-despues', 'hecho-antes'],
  )
  assert.deepEqual(
    ids(groups.retired),
    ['retirado'],
  )
})
