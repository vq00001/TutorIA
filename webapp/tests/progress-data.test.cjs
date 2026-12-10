const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const source = path.resolve(__dirname, '../src/features/progress/progressData.ts')
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
})
const loaded = { exports: {} }
runInNewContext(compiled.outputText, { module: loaded, exports: loaded.exports }, { filename: source })
const { parseProgressViewData, summarizeProgress, buildProgressViewData } = loaded.exports
const plain = (value) => JSON.parse(JSON.stringify(value))

const fixture = () => ({
  concepts: [
    { id: 'functions', label: 'Funciones', score: 0.91, evidenceCount: 3, evidenceExamCount: 2, level: 'mastered' },
    { id: 'limits', label: 'Límites', score: 0.83, evidenceCount: 3, evidenceExamCount: 2, level: 'mastered' },
    { id: 'continuity', label: 'Continuidad', score: 0.72, evidenceCount: 2, level: 'developing' },
    { id: 'derivatives', label: 'Derivadas', score: 0.86, evidenceCount: 4, evidenceExamCount: 1, level: 'mastered' },
    { id: 'chain-rule', label: 'Regla de la cadena', score: 0.42, evidenceCount: 3, evidenceExamCount: 2, level: 'reinforce' },
    { id: 'applications', label: 'Aplicaciones', score: 0.5, evidenceCount: 0, level: 'unknown' },
  ],
  recentExams: [
    { id: 'a1', examId: 'e1', title: 'Control 1', status: 'graded', completedAt: '2026-11-04T12:00:00Z', score: 80, countsForMastery: true, conceptsEvaluated: 2, conceptIds: ['derivatives', 'chain-rule'] },
    { id: 'a2', examId: 'e2', title: 'Control 2', status: 'needs_review', completedAt: '2026-11-05T12:00:00Z', score: null, countsForMastery: false, conceptsEvaluated: 1, conceptIds: ['limits'] },
  ],
})

test('resume niveles, evidencia baja y la métrica del curso', () => {
  const data = parseProgressViewData(fixture())
  assert.equal(data.skipped, 0)
  assert.deepEqual(plain(summarizeProgress(data.concepts)), {
    total: 6, evaluated: 5, mastered: 3, developing: 1, reinforce: 1, unknown: 1, lowEvidence: 2, masteredPercent: 50,
  })
  assert.equal(summarizeProgress([]).masteredPercent, 0)
})

test('omite registros inválidos o duplicados y muestra el resto', () => {
  const data = fixture()
  data.concepts.push({ ...data.concepts[0] })
  data.concepts.push({ id: 'x', label: 'X', score: 1.5, evidenceCount: 1, level: 'developing' })
  data.concepts.push({ id: 'y', label: 'Y', score: 0.5, evidenceCount: 0, level: 'mastered' })
  data.concepts.push('basura')
  data.recentExams.push({ ...data.recentExams[0] })
  data.recentExams.push({ ...data.recentExams[0], id: 'a3', completedAt: 'no-es-fecha' })
  data.recentExams.push({ ...data.recentExams[0], id: 'a4', status: 'graded', score: 150 })
  const parsed = parseProgressViewData(data)
  assert.equal(parsed.concepts.length, 6)
  assert.equal(parsed.recentExams.length, 2)
  assert.equal(parsed.skipped, 7)
})

test('acepta un intento calificado sin puntaje por omitir la autoevaluación', () => {
  const data = fixture()
  data.recentExams.push({ ...data.recentExams[0], id: 'a5', status: 'graded', score: null, countsForMastery: false })
  const parsed = parseProgressViewData(data)
  const unscored = parsed.recentExams.find((exam) => exam.id === 'a5')
  assert.equal(unscored.score, null)
  assert.equal(parsed.skipped, 0)
})

test('recorta descripciones largas en vez de descartar el concepto', () => {
  const data = fixture()
  data.concepts[0].description = 'x'.repeat(5000)
  const [concept] = parseProgressViewData(data).concepts
  assert.equal(concept.description.length, 2000)
  assert.ok(concept.description.endsWith('…'))
})

test('ignora conceptos desconocidos o repetidos de una evaluación y recalcula el conteo', () => {
  const data = fixture()
  data.recentExams[0].conceptIds = ['derivatives', 'derivatives', 'missing']
  data.recentExams[0].conceptsEvaluated = 3
  const [exam] = parseProgressViewData(data).recentExams
  assert.deepEqual(plain(exam.conceptIds), ['derivatives'])
  assert.equal(exam.conceptsEvaluated, 1)
})

test('acepta listas vacías y rechaza solo un formato irreconocible', () => {
  assert.deepEqual(plain(parseProgressViewData({ concepts: [], recentExams: [] })), { concepts: [], recentExams: [], skipped: 0 })
  assert.throws(() => parseProgressViewData({ concepts: 'no' }), /formato inesperado/)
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

const page = readFileSync(path.resolve(__dirname, '../src/pages/ProgressOverview.tsx'), 'utf8')

test('la vista explica dependencias en la leyenda y permite elegir conceptos', () => {
  assert.ok(page.indexOf('className="progress-legend-arrow"') < page.indexOf('className="progress-exams-section"'))
  assert.match(page, /id="progress-concept-select"/)
  assert.match(page, /onNodeSelect=\{onNodeSelect\}/)
})

test('los estilos de progreso viven en styles/ y se adaptan a pantallas estrechas', () => {
  const css = readFileSync(path.resolve(__dirname, '../src/styles/progress.css'), 'utf8')
  const coursePage = readFileSync(path.resolve(__dirname, '../src/pages/CourseProgressPage.tsx'), 'utf8')
  assert.ok(coursePage.includes("'../styles/progress.css'"))
  assert.match(css, /\.progress-concept-copy\{[^}]*overflow-wrap:anywhere/)
  assert.match(css, /@media\(max-width:800px\)\{[^}]*progress-map-layout\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(css, /@media\(max-width:560px\)/)
  assert.match(css, /@media\(max-width:360px\)/)
})
