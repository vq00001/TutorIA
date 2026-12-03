import { useState, type FormEvent } from 'react'
import { applyCourseGraph, previewCourseGraph, previewCourseGraphPdf, type GraphProposal } from '../../services/databaseApi'

type GraphSource = { title: string; text: string; pdf?: File }
const MAX_TEXT_BYTES = 800_000
const MAX_PDF_BYTES = 20 * 1024 * 1024

export function GraphProposalPanel({ courseId }: { courseId: string }) {
  const [source, setSource] = useState<GraphSource | null>(null)
  const [target, setTarget] = useState('')
  const [proposal, setProposal] = useState<GraphProposal | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function generate(event: FormEvent) {
    event.preventDefault()
    if (!source) return
    if (!source.pdf && (!source.text.trim() || source.text.length > 200_000)) {
      setError('El texto debe contener entre 1 y 200 000 caracteres.')
      return
    }
    setBusy(true); setError(''); setProposal(null)
    try {
      const targetConcepts = target ? Number(target) : null
      setProposal(source.pdf
        ? await previewCourseGraphPdf(courseId, source.pdf, targetConcepts)
        : await previewCourseGraph(courseId, source.text, source.title, targetConcepts))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo generar el grafo.')
    } finally { setBusy(false) }
  }

  async function apply() {
    if (!proposal) return
    setBusy(true); setError('')
    try {
      await applyCourseGraph(courseId, proposal)
      window.location.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el grafo.')
      setBusy(false)
    }
  }

  return <section className="graph-proposal">
    <h2>Proponer grafo inicial</h2>
    <p>Sube un PDF con texto extraíble, un archivo de texto o Markdown. Revisa los conceptos y relaciones antes de guardarlos en el curso.</p>
    <form onSubmit={(event) => { void generate(event) }}>
      <label>Fuente (.pdf, .txt o .md) <input type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" required onChange={(event) => {
        const file = event.target.files?.[0]
        setProposal(null); setError(''); setSource(null)
        if (!file) return
        if (/\.pdf$/i.test(file.name)) {
          if (file.size > MAX_PDF_BYTES) {
            setError('Elige un archivo PDF de hasta 20 MiB.')
            return
          }
          setSource({ title: file.name, text: '', pdf: file })
          return
        }
        if (!/\.(txt|md)$/i.test(file.name) || file.size > MAX_TEXT_BYTES) {
          setError('Elige un archivo .txt o .md de hasta 800 KB, o un PDF de hasta 20 MiB.')
          return
        }
        void file.text().then((text) => setSource({ title: file.name, text }))
      }} /></label>
      <label>Conceptos aproximados (opcional) <input type="number" min="1" max="400" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      <button type="submit" disabled={busy || !source}>{busy ? 'Generando propuesta…' : 'Generar propuesta'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {proposal && <div>
      <h3>Propuesta: {proposal.nodes.length} conceptos y {proposal.edges.length} relaciones</h3>
      <ol>{proposal.nodes.map((node) => <li key={node.ref}><strong>{node.ref}: {node.label}</strong> — {node.description}</li>)}</ol>
      <h3>Dependencias propuestas</h3>
      <ol>{proposal.edges.map((edge, index) => <li key={`${edge.sourceRef}-${edge.targetRef}-${index}`}>{edge.sourceRef} → {edge.targetRef}: {edge.reason}</li>)}</ol>
      <button type="button" disabled={busy} onClick={() => { void apply() }}>Guardar esta propuesta</button>
    </div>}
  </section>
}
