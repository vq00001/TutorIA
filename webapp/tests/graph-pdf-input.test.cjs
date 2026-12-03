const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

const componentPath = path.resolve(__dirname, '../src/components/graph/GraphProposalPanel.tsx')

function find(element, predicate) {
  if (!element || typeof element !== 'object') return undefined
  if (predicate(element)) return element
  const children = element.props?.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = find(child, predicate)
    if (found) return found
  }
  return undefined
}

function mountPanel() {
  const states = []
  let stateIndex = 0
  const calls = []
  const proposal = {
    schemaVersion: 1,
    model: 'test',
    inputs: [],
    parameters: { targetConcepts: null, includePrerequisites: true },
    stages: { extraction: 'completed', consolidation: 'skipped', prerequisites: 'completed' },
    nodes: [],
    edges: [],
    merges: [],
  }
  const jsx = (type, props) => ({ type, props })
  const mocks = {
    react: {
      useState(initial) {
        const index = stateIndex++
        if (!(index in states)) states[index] = initial
        return [states[index], (value) => { states[index] = value }]
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '../../services/databaseApi': {
      applyCourseGraph: async () => {},
      previewCourseGraph: async () => proposal,
      previewCourseGraphPdf: async (...args) => {
        calls.push(args)
        return proposal
      },
    },
  }
  const compiled = ts.transpileModule(readFileSync(componentPath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: componentPath,
  })
  const module = { exports: {} }
  runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require(specifier) {
      assert.ok(specifier in mocks, 'Importación no prevista: ' + specifier)
      return mocks[specifier]
    },
  }, { filename: componentPath })

  return {
    calls,
    proposal,
    render() {
      stateIndex = 0
      return module.exports.GraphProposalPanel({ courseId: 'curso-test' })
    },
  }
}

test('acepta un PDF y lo envía a la vista previa del grafo', async () => {
  const panel = mountPanel()
  let tree = panel.render()
  const input = find(tree, (element) => element.type === 'input' && element.props.type === 'file')
  assert.match(input.props.accept, /\.pdf/i)

  const file = { name: 'apuntes.pdf', size: 1024, type: 'application/pdf' }
  input.props.onChange({ target: { files: [file] } })
  tree = panel.render()
  const submit = find(tree, (element) => element.type === 'button' && element.props.type === 'submit')
  assert.equal(submit.props.disabled, false)

  const form = find(tree, (element) => element.type === 'form')
  form.props.onSubmit({ preventDefault() {} })
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(panel.calls.length, 1)
  assert.equal(panel.calls[0][0], 'curso-test')
  assert.equal(panel.calls[0][1], file)
})
