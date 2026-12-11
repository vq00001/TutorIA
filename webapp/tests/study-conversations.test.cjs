const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/services/studyConversations.ts')

function load(storage) {
  const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: sourcePath,
  })
  const loaded = { exports: {} }
  runInNewContext(compiled.outputText, {
    module: loaded,
    exports: loaded.exports,
    localStorage: storage,
    Map,
    Set,
  }, { filename: sourcePath })
  return loaded.exports
}

function memoryStorage() {
  const items = new Map()
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
  }
}

test('cada clase tiene su conversación aunque el backend repita la sesión de estudio', () => {
  const storage = memoryStorage()
  const api = load(storage)
  api.rememberStudyConversation('curso', 'sesion', 'Clase 1', 'chat-1')

  assert.equal(api.getStudyConversation('curso', 'sesion', 'Clase 1'), 'chat-1')
  assert.equal(api.getStudyConversation('curso', 'sesion', 'Clase 3'), undefined)
  assert.equal(api.getStudyConversation('otro-curso', 'sesion', 'Clase 1'), undefined)

  api.rememberStudyConversation('curso', 'sesion', 'Clase 3', 'chat-3')
  assert.deepEqual([...api.getStudyConversationIds('curso')].sort(), ['chat-1', 'chat-3'])
})

test('la asociación sobrevive a recargar la página', () => {
  const storage = memoryStorage()
  load(storage).rememberStudyConversation('curso', 'sesion', 'Límites: definición', 'chat-1')

  const reloaded = load(storage)
  assert.equal(reloaded.getStudyConversation('curso', 'sesion', 'Límites: definición'), 'chat-1')
  assert.equal(reloaded.getStudyConversation('curso', 'sesion', 'Derivadas'), undefined)
})
