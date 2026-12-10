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
    module,
    exports: module.exports,
    require(name) {
      if (name === './authApi') return { authorizedFetch: fetchMock }
      if (name === './documentApi') return { uploadCourseDocuments: async () => [] }
      if (name === './utils') return { responseError: async (_response, fallback) => fallback }
      if (name === './conversationApi') return { iterateConversationMessagePages: async function* () {} }
      throw new Error(`Unexpected import: ${name}`)
    },
    URLSearchParams,
    Date,
  })
  return module.exports
}

const summaries = Array.from({ length: 3 }, (_, index) => ({
  id: `material-${index + 1}`,
  courseId: 'course-1',
  generationId: `generation-${index + 1}`,
  title: `Resumen ${index + 1}`,
  type: 'summary',
  status: 'active',
  schemaVersion: 1,
  createdAt: `2026-12-0${index + 1}T12:00:00Z`,
}))

test('lista materiales generados usando cursor y envelope del contrato', async () => {
  const calls = []
  const api = loadService(async (url) => {
    calls.push(url)
    const parsed = new URL(url, 'http://fixture.invalid')
    const page = parsed.searchParams.has('beforeId') ? [summaries[2]] : summaries.slice(0, 2)
    return Response.json({
      data: page,
      nextCursor: parsed.searchParams.has('beforeId')
        ? null
        : { beforeCreatedAt: summaries[1].createdAt, beforeId: summaries[1].id },
    })
  })

  const result = await api.listGeneratedMaterials('course-1')

  assert.deepEqual(calls.map((url) => new URL(url, 'http://fixture.invalid').pathname), [
    '/api/v1/courses/course-1/materials',
    '/api/v1/courses/course-1/materials',
  ])
  assert.equal(new URL(calls[0], 'http://fixture.invalid').searchParams.get('limit'), '50')
  assert.equal(new URL(calls[1], 'http://fixture.invalid').searchParams.get('beforeId'), 'material-2')
  assert.deepEqual(JSON.parse(JSON.stringify(result)), summaries)
})

test('obtiene detalle y contenido del material por id', async () => {
  const calls = []
  const content = { content_markdown: '# Lección\nTexto' }
  const material = { ...summaries[0], content }
  const api = loadService(async (url, options) => {
    calls.push({ url, options })
    return Response.json({ data: material })
  })

  const result = await api.getGeneratedMaterial('course-1', 'material/a')

  assert.equal(calls[0].url, '/api/v1/courses/course-1/materials/material%2Fa')
  assert.equal(calls[0].options, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), material)
})
