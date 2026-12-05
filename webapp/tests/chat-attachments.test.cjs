const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const test = require('node:test')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

const source = readFileSync(join(__dirname, '../src/services/documentApi.ts'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText

function loadDocumentApi(authorizedFetch, schedule = (callback, delay) => (
  setTimeout(callback, delay === 1000 ? 0 : delay)
)) {
  const exports = {}
  runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === './authApi') return { authorizedFetch }
      if (name === './utils') return { responseError: (_response, fallback) => fallback }
      throw new Error(`Unexpected import: ${name}`)
    },
    AbortController,
    File,
    FormData,
    crypto,
    clearTimeout,
    setTimeout: schedule,
  })
  return exports
}

const json = (data) => Response.json({ data })

test('waits for new and duplicate attachments and normalizes upload MIME', async () => {
  const statuses = {
    'existing-id': ['processing', 'ready'],
    'new-id': ['queued', 'processing', 'ready'],
  }
  const calls = []
  const api = loadDocumentApi(async (url, options) => {
    if (options.method === 'POST') {
      const files = options.body.getAll('files')
      assert.deepEqual(files.map((file) => file.type), ['text/markdown', 'application/pdf'])
      return json([
        { documentId: null, existingDocumentId: 'existing-id', duplicate: true },
        { documentId: 'new-id', duplicate: false },
      ])
    }
    assert.equal(url.split('/').at(-1), 'status')
    const id = url.split('/').at(-2)
    calls.push(id)
    return json({ status: statuses[id].shift() })
  })

  await api.prepareChatAttachments('course', [
    new File(['# Guide'], 'guide.md', { type: 'text/x-markdown' }),
    new File(['PDF'], 'notes.pdf'),
  ])
  assert.deepEqual(calls, ['existing-id', 'new-id', 'existing-id', 'new-id', 'new-id'])
})

test('rejects a failed duplicate with the attachment name', async () => {
  const api = loadDocumentApi(async (_url, options) => (
    options.method === 'POST'
      ? json([{ documentId: null, existingDocumentId: 'existing-id', duplicate: true }])
      : json({ status: 'failed' })
  ))

  await assert.rejects(
    api.prepareChatAttachments('course', [new File(['broken'], 'broken.pdf')]),
    /No se pudo procesar el adjunto «broken\.pdf»/,
  )
})

test('rejects a duplicate without an available document reference', async () => {
  const api = loadDocumentApi(async (_url, options) => {
    assert.equal(options.method, 'POST')
    return json([{ documentId: null, duplicate: true }])
  })

  await assert.rejects(
    api.prepareChatAttachments('course', [new File(['guide'], 'guide.txt')]),
    /No se pudo identificar el adjunto «guide\.txt»/,
  )
})

test('reports timeout and aborts an outstanding status request', async () => {
  let requestedStatus = false
  const api = loadDocumentApi(async (_url, options) => {
    if (options.method === 'POST') return json([{ documentId: 'new-id', duplicate: false }])
    requestedStatus = true
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
    })
  }, (callback) => setTimeout(callback, 0))

  await assert.rejects(
    api.prepareChatAttachments('course', [new File(['notes'], 'notes.txt')]),
    /Se agotó el tiempo de espera/,
  )
  assert.equal(requestedStatus, true)
})
