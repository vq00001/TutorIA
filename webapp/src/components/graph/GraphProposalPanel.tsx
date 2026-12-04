import { useState, type FormEvent } from 'react'
import { applyCourseGraph, previewCourseGraph, type GraphProposal } from '../../services/databaseApi'
import { authorizedFetch } from '../../services/authApi'
import type { MaterialFile } from '../../types'
import { compatible_file_formats } from '../../types'

export function GraphProposalPanel({ courseId, materials = [], onApplied }: { courseId: string; materials?: MaterialFile[]; onApplied?: () => void }) {
  const [source, setSource] = useState<{ title: string; text: string } | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [target, setTarget] = useState('')
  const [proposal, setProposal] = useState<GraphProposal | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function generate(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError(''); setProposal(null)
    try {
      const sources = await Promise.all(selectedIds.map(async (id) => {
        const material = materials.find((item) => item.id === id)
        if (!material) return null
        const response = await authorizedFetch(`/api/v1/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(id)}/download`)
        if (!response.ok) throw new Error(`No se pudo leer ${material.name}.`)
        return { title: material.name, text: await response.text() }
      }))
      if (uploadedFile) sources.push({ title: uploadedFile.name, text: await uploadedFile.text() })
      const usableSources = sources.filter((item): item is { title: string; text: string } => Boolean(item))
      if (!usableSources.length) throw new Error('Selecciona al menos un archivo.')
      const invalidSource = usableSources.find((item) => !item.text.trim() || item.text.length > 200_000)
      if (invalidSource) throw new Error(`${invalidSource.title} debe contener entre 1 y 200 000 caracteres.`)
      const proposals = await Promise.all(usableSources.map((item) => previewCourseGraph(courseId, item.text, item.title, target ? Number(target) : null)))
      setProposal(proposals[0])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo generar el grafo.')
    } finally { setBusy(false) }
  }

  async function apply() {
    if (!proposal) return
    setBusy(true); setError('')
    try {
      await applyCourseGraph(courseId, proposal)
      onApplied?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el grafo.')
      setBusy(false)
    }
  }

  return <section className="graph-proposal">
    <p>Selecciona materiales del curso o añade archivos. Revisa la propuesta antes de guardarla.</p>
    <form onSubmit={(event) => { void generate(event) }}>
      <fieldset className="graph-source-list"><legend>Archivos del curso</legend>{materials.filter((item) => !['processing', 'queued', 'failed'].includes(item.status ?? 'ready')).length ? materials.map((material) => <label className="graph-source-option" key={material.id}><input type="checkbox" checked={selectedIds.includes(material.id)} disabled={['processing', 'queued', 'failed'].includes(material.status ?? 'ready')} onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, material.id] : ids.filter((id) => id !== material.id))} /><span><strong>{material.name}</strong><small>{material.status === 'ready' || !material.status ? 'Disponible' : material.status}</small></span></label>) : <p className="graph-no-sources">No hay archivos disponibles. Puedes subir uno nuevo.</p>}</fieldset>
      <label className="graph-upload-label">Subir archivos nuevos<input type="file" accept={compatible_file_formats} multiple onChange={(event) => {
        const file = event.target.files?.[0]
        setProposal(null); setError(''); setUploadedFile(null)
        if (!file) return
        if (!/\.(txt|md)$/i.test(file.name) || file.size > 800_000) {
          setError('Elige un archivo .txt o .md de hasta 800 KB.')
          return
        }
        setUploadedFile(file)
      }} /></label>
      <label>Conceptos aproximados (opcional) <input type="number" min="1" max="400" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      <button className="primary-button" type="submit" disabled={busy || (!selectedIds.length && !uploadedFile)}>{busy ? 'Generando propuesta…' : 'Generar propuesta'}</button>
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
