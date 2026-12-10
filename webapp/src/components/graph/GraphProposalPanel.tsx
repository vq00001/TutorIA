import { ModelFallbackNotice } from '../ui/ModelFallbackNotice'
import { applyCourseGraph, previewCourseGraph, previewCourseGraphPdf, type GraphProposal } from '../../services/databaseApi'
import { useState, type FormEvent } from 'react'
import type { MaterialFile } from '../../types'
import { compatible_file_formats } from '../../types'

const MAX_TEXT_BYTES = 800_000
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_LENGTH = 200_000


export function GraphProposalPanel({
  courseId,
  materials = [],
  onApplied,
}: {
  courseId: string
  materials?: MaterialFile[]
  onApplied?: () => void
}) {

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [target, setTarget] = useState('')
  const [proposal, setProposal] = useState<GraphProposal | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function generate(event: FormEvent) {
    event.preventDefault()

    setBusy(true)
    setError('')
    setProposal(null)

    try {
      const targetConcepts = target ? Number(target) : null

      // Procesar archivo PDF por separado
      if (uploadedFile?.name.toLowerCase().endsWith('.pdf')) {
        if (selectedIds.length) {
          throw new Error(
            'Para generar una propuesta desde un PDF, desmarca los materiales del curso.'
          )
        }

        const result = await previewCourseGraphPdf(
          courseId,
          uploadedFile,
          targetConcepts
        )

        setProposal(result)
        return
      }

      const sources = uploadedFile
        ? [{ sourceId: 'uploaded-text', title: uploadedFile.name, text: await uploadedFile.text() }]
        : []

      if (!selectedIds.length && !sources.length) {
        throw new Error('Selecciona al menos un archivo.')
      }
      if (sources.some((source) => !source.text.trim() || source.text.length > MAX_TEXT_LENGTH)) {
        throw new Error('El archivo de texto debe contener entre 1 y 200 000 caracteres.')
      }

      const result = await previewCourseGraph(courseId, selectedIds, sources, targetConcepts)

      setProposal(result)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'No se pudo generar el grafo.'
      )
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    if (!proposal) return

    setBusy(true)
    setError('')

    try {
      await applyCourseGraph(courseId, proposal)
      onApplied?.()
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'No se pudo guardar el grafo.'
      )
    } finally {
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
        if (/\.pdf$/i.test(file.name)) {
          if (file.size > MAX_PDF_BYTES) {
            setError('Elige un archivo PDF de hasta 20 MiB.')
            return
          }
          setUploadedFile(file)
          return
        }
        if (!/\.(txt|md)$/i.test(file.name) || file.size > MAX_TEXT_BYTES) {
          setError('Elige un archivo .txt o .md de hasta 800 KB, o un PDF de hasta 20 MiB.')
          return
        }
        setUploadedFile(file)
      }} /></label>
      <label>Conceptos aproximados (opcional) <input type="number" min="1" max="400" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      <button
        className="primary-button"
        type="submit"
        disabled={busy || (!selectedIds.length && !uploadedFile)}
      >
        {busy ? (
          <>
            Generando propuesta
            <div className="spinner"></div>
          </>
        ) : (
          <>Generar Propuesta</>
        )}
      </button>

    </form>
    {error && <p role="alert">{error}</p>}
    {proposal && <div>
      <ModelFallbackNotice trace={proposal.modelTrace} />
      <h3>Propuesta: {proposal.nodes.length} conceptos y {proposal.edges.length} relaciones</h3>
      <ol>{proposal.nodes.map((node) => <li key={node.ref}><strong>{node.ref}: {node.label}</strong> — {node.description}</li>)}</ol>
      <h3>Dependencias propuestas</h3>
      <ol>{proposal.edges.map((edge, index) => <li key={`${edge.sourceRef}-${edge.targetRef}-${index}`}>{edge.sourceRef} → {edge.targetRef}: {edge.reason}</li>)}</ol>
      <button type="button" disabled={busy} onClick={() => { void apply() }}>Guardar esta propuesta</button>
    </div>}
  </section>
}
