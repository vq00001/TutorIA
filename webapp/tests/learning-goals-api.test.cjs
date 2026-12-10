const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

const file = path.resolve(__dirname, '../src/services/databaseApi.ts')
const code = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, fileName: file,
}).outputText
function load(fetchMock) {
  const module = { exports: {} }
  runInNewContext(code, { module, exports: module.exports, URLSearchParams, Date,
    require(name) {
      if (name === './authApi') return { authorizedFetch: fetchMock }
      if (name === './documentApi') return { uploadCourseDocuments: async () => [] }
      if (name === './utils') return { responseError: async (_response, fallback) => fallback }
      if (name === './conversationApi') return { iterateConversationMessagePages: async function* () {} }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return module.exports
}

test('GET objetivos devuelve la lista del envelope data', async () => {
  const calls = []
  const api = load(async (url, options) => { calls.push({ url, options }); return Response.json({ data: [{ id: 'goal-1', title: 'Repasar', status: 'active', target_date: null, concept_ids: ['concept-1'], created_at: '2026-12-09T00:00:00Z' }] }) })
  const goals = await api.listLearningGoals('course-1')
  assert.equal(calls[0].url, '/api/v1/courses/course-1/learning-goals')
  assert.equal(calls[0].options, undefined)
  assert.equal(goals[0].title, 'Repasar')
  assert.deepEqual(goals[0].concept_ids, ['concept-1'])
})

test('POST objetivo envía title, conceptIds y targetDate; PATCH envía el estado permitido', async () => {
  const calls = []
  const api = load(async (url, options) => { calls.push({ url, options }); return Response.json({ data: { id: 'goal-1' } }) })
  await api.createLearningGoal('course-1', { title: 'Repasar', conceptIds: ['concept-1'], targetDate: '2026-12-20' })
  await api.updateLearningGoalStatus('course-1', 'goal-1', 'completed')
  assert.equal(calls[0].url, '/api/v1/courses/course-1/learning-goals')
  assert.equal(calls[0].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].options.body), { title: 'Repasar', conceptIds: ['concept-1'], targetDate: '2026-12-20' })
  assert.equal(calls[1].url, '/api/v1/courses/course-1/learning-goals/goal-1')
  assert.equal(calls[1].options.method, 'PATCH')
  assert.deepEqual(JSON.parse(calls[1].options.body), { status: 'completed' })
})
