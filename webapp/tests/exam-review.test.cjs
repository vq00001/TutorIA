const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/features/exams/examReview.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

function loadReview() {
  const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: sourcePath,
  })
  const loaded = { exports: {} }
  runInNewContext(compiled.outputText, { module: loaded, exports: loaded.exports }, {
    filename: sourcePath,
  })
  return loaded.exports
}

const question = (type, answer, maxPoints = 1) => ({
  type,
  maxPoints,
  answer: {
    selectedOptionIds: [],
    textAnswer: null,
    points: 0,
    gradeStatus: 'accepted',
    gradeMethod: 'deterministic',
    ...answer,
  },
})

test('clasifica cada respuesta según su nota y no según el color', () => {
  const { answerOutcome } = loadReview()
  assert.equal(answerOutcome(question('multiple', { selectedOptionIds: ['a'], points: 1 })), 'correct')
  assert.equal(answerOutcome(question('alternatives', { selectedOptionIds: ['b'], points: 0 })), 'incorrect')
  assert.equal(answerOutcome(question('true-false', {})), 'unanswered')
  assert.equal(answerOutcome(question('development', { textAnswer: '  ' })), 'unanswered')
  assert.equal(
    answerOutcome(question('development', { textAnswer: 'algo', points: null, gradeStatus: 'needs_review', gradeMethod: null })),
    'pending',
  )
  assert.equal(
    answerOutcome(question('development', { textAnswer: 'algo', points: 0.5, gradeMethod: 'manual' })),
    'partial',
  )
})

test('cuenta autoevaluaciones pendientes', () => {
  const { pendingSelfAssessments } = loadReview()
  const review = {
    questions: [
      question('development', { gradeStatus: 'needs_review' }),
      question('development', { gradeStatus: 'needs_review' }),
      question('multiple', {}),
    ],
  }
  assert.equal(pendingSelfAssessments(review), 2)
})

test('lee criterios de rúbrica generada e ignora entradas inválidas', () => {
  const { rubricCriteria } = loadReview()
  assert.deepEqual(plain(rubricCriteria(null)), [])
  assert.deepEqual(plain(rubricCriteria({ criteria: 'texto' })), [])
  assert.deepEqual(
    plain(
      rubricCriteria({
        criteria: [
          { name: 'Definición', description: 'Usa el límite', points: 1 },
          { name: 'Ejemplo', maxPoints: 0.5 },
          { name: ' ' },
          null,
          { description: 'sin nombre' },
        ],
      }),
    ),
    [
      { name: 'Definición', description: 'Usa el límite', points: 1 },
      { name: 'Ejemplo', points: 0.5 },
    ],
  )
})
