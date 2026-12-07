const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const source = path.resolve(__dirname, '../src/prototypes/progressPreview/progressPreviewData.ts')
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
})
const loaded = { exports: {} }
runInNewContext(compiled.outputText, { module: loaded, exports: loaded.exports }, { filename: source })
const { parseProgressViewData, summarizeProgress, previewProgressData } = loaded.exports
const copy = (value) => JSON.parse(JSON.stringify(value))

test('valida los datos de muestra y resume los niveles', () => {
  const data = parseProgressViewData(copy(previewProgressData))
  assert.equal(data.concepts.length, 6)
  assert.equal(data.recentExams.length, 3)
  assert.deepEqual(JSON.parse(JSON.stringify(summarizeProgress(data.concepts))), { total: 6, evaluated: 5, mastered: 3, reinforce: 1 })
})

test('rechaza conceptos y evaluaciones duplicados', () => {
  const concepts = copy(previewProgressData)
  concepts.concepts.push({ ...concepts.concepts[0] })
  assert.throws(() => parseProgressViewData(concepts), /duplicado/)
  const exams = copy(previewProgressData)
  exams.recentExams.push({ ...exams.recentExams[0] })
  assert.throws(() => parseProgressViewData(exams), /duplicado/)
})

test('rechaza nivel inválido, notas fuera de rango y conteos no enteros', () => {
  const cases = [
    (data) => { data.concepts[0].level = 'expert' },
    (data) => { data.concepts[0].score = 1.01 },
    (data) => { data.concepts[0].score = Number.NaN },
    (data) => { data.concepts[0].evidenceCount = -1 },
    (data) => { data.concepts[0].evidenceCount = 0 },
    (data) => { data.recentExams[0].score = 101 },
    (data) => { data.recentExams[0].conceptsEvaluated = 1.5 },
  ]
  for (const mutate of cases) {
    const data = copy(previewProgressData)
    mutate(data)
    assert.throws(() => parseProgressViewData(data))
  }
})

test('rechaza padres inexistentes y ciclos de dependencia', () => {
  const missing = copy(previewProgressData)
  missing.concepts[0].parentId = 'absent'
  assert.throws(() => parseProgressViewData(missing), /padre/)
  const cycle = copy(previewProgressData)
  cycle.concepts[0].parentId = 'continuity'
  assert.throws(() => parseProgressViewData(cycle), /circular/)
})

test('acepta etiquetas hasta 255 caracteres y rechaza las más largas', () => {
  const accepted = copy(previewProgressData)
  accepted.concepts[0].label = 'x'.repeat(255)
  assert.equal(parseProgressViewData(accepted).concepts[0].label.length, 255)
  const rejected = copy(previewProgressData)
  rejected.concepts[0].label = 'x'.repeat(256)
  assert.throws(() => parseProgressViewData(rejected), /label/)
})

test('rechaza fechas inválidas y admite listas sin resultados', () => {
  const invalid = copy(previewProgressData)
  invalid.recentExams[0].completedAt = 'no-es-fecha'
  assert.throws(() => parseProgressViewData(invalid), /Fecha/)
  assert.deepEqual(JSON.parse(JSON.stringify(parseProgressViewData({ concepts: [], recentExams: [] }))), { concepts: [], recentExams: [] })
})

const previewPage = readFileSync(path.resolve(__dirname, '../src/prototypes/progressPreview/ProgressPreviewPage.tsx'), 'utf8')
const previewCss = readFileSync(path.resolve(__dirname, '../src/prototypes/progressPreview/progress-preview.css'), 'utf8')

test('muestra los exámenes después del aviso de dependencias', () => {
  const dependency = previewPage.indexOf('className="progress-dependency-note"')
  const exams = previewPage.indexOf('className="progress-exams-section"')
  assert.ok(dependency >= 0 && exams > dependency)
})

test('protege nombres largos y adapta la vista en pantallas estrechas', () => {
  assert.match(previewCss, /\.progress-concept-copy\{[^}]*overflow-wrap:anywhere/)
  assert.match(previewCss, /@media\(max-width:560px\)/)
  assert.match(previewCss, /@media\(max-width:360px\)/)
  assert.match(previewCss, /grid-template-columns:minmax\(0,1fr\)/)
})

const { getRecentExamsForConcept } = loaded.exports

test('muestra las evaluaciones asociadas al concepto seleccionado', () => {
  const related = getRecentExamsForConcept(previewProgressData.recentExams, 'chain-rule')
  assert.deepEqual(Array.from(related, (exam) => exam.id), ['exam-1'])
  assert.equal(getRecentExamsForConcept(previewProgressData.recentExams, 'applications').length, 0)
})

test('rechaza referencias de conceptos inexistentes o repetidos en una evaluación', () => {
  const missing = copy(previewProgressData)
  missing.recentExams[0].conceptIds[0] = 'missing'
  assert.throws(() => parseProgressViewData(missing), /inexistente/)
  const repeated = copy(previewProgressData)
  repeated.recentExams[0].conceptIds = ['functions', 'functions', 'derivatives', 'chain-rule']
  assert.throws(() => parseProgressViewData(repeated), /repetido/)
  const countMismatch = copy(previewProgressData)
  countMismatch.recentExams[0].conceptsEvaluated = 3
  assert.throws(() => parseProgressViewData(countMismatch), /no coincide/)
})

test('mantiene el panel seleccionable y apilado en tamaños estrechos', () => {
  assert.match(previewPage, /aria-pressed=\{selectedConceptId === concept\.id\}/)
  assert.match(previewPage, /progress-concept-details/)
  assert.match(previewCss, /progress-map-layout\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(previewCss, /progress-concept-name\{[^}]*overflow-wrap:anywhere/)
})
