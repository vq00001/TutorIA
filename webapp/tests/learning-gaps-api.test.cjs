const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const source = path.resolve(__dirname, '../src/services/databaseApi.ts')
const code = ts.transpileModule(readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, fileName: source }).outputText
function load(fetchMock) {
  const module = { exports: {} }
  runInNewContext(code, { module, exports: module.exports, URLSearchParams, Date, require(name) {
    if (name === './authApi') return { authorizedFetch: fetchMock }
    if (name === './documentApi') return { uploadCourseDocuments: async () => [] }
    if (name === './utils') return { responseError: async (_response, fallback) => fallback }
    if (name === './conversationApi') return { iterateConversationMessagePages: async function* () {} }
    throw new Error(`Unexpected import: ${name}`)
  } })
  return module.exports
}
const gapResult = { userId:'user-1', courseId:'course-1', weak:[], newNodes:[], recommendations:[], discarded:0 }

test('preview envía resultados y umbral y conserva DTO del servidor', async () => {
  const calls=[]; const api=load(async(url, options)=>{calls.push({url,options});return Response.json({data:gapResult})})
  const input={results:[{conceptId:'concept-1',correct:1,total:4}],threshold:0.4}
  const result=await api.previewLearningGaps('course-1',input)
  assert.equal(calls[0].url,'/api/v1/courses/course-1/knowledge-graph/learning-gaps/preview')
  assert.equal(calls[0].options.method,'POST')
  assert.deepEqual(JSON.parse(calls[0].options.body),input)
  assert.deepEqual(JSON.parse(JSON.stringify(result)),gapResult)
})

test('acepta, lista brechas y recupera el grafo personalizado', async()=>{
  const paths=[]; const api=load(async(url)=>{paths.push(url);return Response.json({data:{nodes:[],recommendations:[],edges:[],studyOrder:[],studyOrderError:null}})})
  await api.acceptLearningGaps('course-1',{newNodes:[],recommendations:[{targetConceptId:'concept-1',existingConceptId:'concept-2',newNodeRef:null,reason:'Repasar'}]})
  await api.getAcceptedLearningGaps('course-1')
  await api.getPersonalizedGraph('course-1')
  assert.deepEqual(paths,['/api/v1/courses/course-1/knowledge-graph/learning-gaps/accept','/api/v1/courses/course-1/knowledge-graph/learning-gaps/accepted','/api/v1/courses/course-1/knowledge-graph/personalized'])
})
