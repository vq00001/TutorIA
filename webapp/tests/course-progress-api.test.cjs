const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

const source = path.resolve(__dirname, '../src/services/databaseApi.ts')
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText

function loadService(fetchMock) {
  const module = { exports: {} }
  runInNewContext(compiled, {
    module, exports: module.exports, URLSearchParams, Date,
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

test('consulta progreso y valida el modelo de dominio por concepto', async () => {
  const row = { concept_id: 'concept-1', label: 'Álgebra', evidence_count: 4, score: 0.75, level: 'developing' }
  const calls = []
  const api = loadService(async (url, options) => {
    calls.push({ url, options })
    return Response.json({ data: [row] })
  })

  const data = await api.getCourseProgress('course-1')

  assert.equal(calls[0].url, '/api/v1/courses/course-1/progress')
  assert.equal(calls[0].options, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(data)), [row])
})
