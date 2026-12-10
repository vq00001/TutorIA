const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sharedSource = path.resolve(__dirname, '../src/features/progress/progressData.ts')
const source = path.resolve(__dirname, '../src/prototypes/progressPreview/progressPreviewData.ts')
const sharedCompiled = ts.transpileModule(readFileSync(sharedSource, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: sharedSource,
})
const shared = { exports: {} }
runInNewContext(sharedCompiled.outputText, { module: shared, exports: shared.exports }, { filename: sharedSource })
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
})
const loaded = { exports: {} }
runInNewContext(compiled.outputText, { module: loaded, exports: loaded.exports, require: () => shared.exports }, { filename: source })
const { parseProgressViewData, summarizeProgress, previewProgressData, buildProgressViewData } = loaded.exports
const copy = (value) => JSON.parse(JSON.stringify(value))

test('valida los datos de muestra y resume los niveles', () => {
  const data = parseProgressViewData(copy(previewProgressData))
  assert.equal(data.concepts.length, 6)
  assert.equal(data.recentExams.length, 3)
  assert.deepEqual(JSON.parse(JSON.stringify(summarizeProgress(data.concepts))), { total: 6, evaluated: 5, mastered: 3, developing: 1, reinforce: 1, unknown: 1, lowEvidence: 2, masteredPercent: 50 })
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

const previewPage = readFileSync(path.resolve(__dirname, '../src/pages/ProgressOverview.tsx'), 'utf8')
const previewCss = readFileSync(path.resolve(__dirname, '../src/prototypes/progressPreview/progress-preview.css'), 'utf8')

test('explica las dependencias en la leyenda, antes de los exámenes', () => {
  const dependency = previewPage.indexOf('className="progress-legend-arrow"')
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
  const courseProgressPage = readFileSync(path.resolve(__dirname, '../src/pages/CourseProgressPage.tsx'), 'utf8')
  assert.ok(courseProgressPage.includes("../prototypes/progressPreview/progress-preview.css"))
  assert.match(previewPage, /id="progress-concept-select"/)
  assert.match(previewPage, /onNodeSelect=\{onNodeSelect\}/)
  assert.match(previewPage, /progress-concept-details/)
  assert.match(previewCss, /@media\(max-width:800px\)\{[^}]*progress-map-layout\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(previewCss, /progress-map-graph\{height:220px\}/)
  assert.match(previewCss, /progress-map-graph \.graph-canvas\{position:absolute;inset:42px 8px 8px;height:auto\}/)
})

test('adapta las respuestas reales de dominio, grafo y exámenes a la vista', () => {
  const graph = {
    nodes: [
      { key: 'c1', attributes: { label: 'Funciones', description: 'Relaciones entre variables' } },
      { key: 'c2', attributes: { label: 'Derivadas', description: '' } },
    ],
    edges: [{ source: 'c1', target: 'c2' }],
  }
  const mapped = buildProgressViewData(
    [
      { conceptId: 'c1', label: 'Antiguo', evidenceCount: 0, score: 0.5, level: 'unknown' },
      { conceptId: 'c2', label: 'Derivadas', evidenceCount: 1, score: 0.67, level: 'developing' },
    ],
    [{ id: 'attempt-1', examId: 'exam-1', title: 'Control', completedAt: '2026-11-04T12:00:00Z', score: 80, conceptsEvaluated: 1, conceptIds: ['c2'] }],
    graph,
  )
  assert.equal(mapped.concepts[0].label, 'Funciones')
  assert.equal(mapped.concepts[0].description, 'Relaciones entre variables')
  assert.equal(mapped.concepts[1].level, 'developing')
  assert.equal(mapped.recentExams[0].conceptIds[0], 'c2')
})
