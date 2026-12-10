import { ModelFallbackNotice } from '../ui/ModelFallbackNotice'
import { applyCourseGraph, previewCourseGraph, previewCourseGraphPdf, type GraphProposal } from '../../services/databaseApi'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { MaterialFile } from '../../types'
import { compatible_file_formats } from '../../types'
import { useToast } from '../../contexts/ToastContext'
import { Upload } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

const MAX_TEXT_BYTES = 800_000
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_LENGTH = 200_000
const proposalsByCourse = new Map<string, GraphProposal>()


export function GraphProposalPanel({
  courseId,
  materials = [],
  onApplied,
}: {
  courseId: string
  materials?: MaterialFile[]
  onApplied?: () => void | Promise<void>
}) {
  const toast = useToast()
  const navigate = useNavigate()
  const mounted = useRef(true)
  const fileInput = useRef<HTMLInputElement>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [target, setTarget] = useState('')
  const [proposal, setProposal] = useState<GraphProposal | null>(() => proposalsByCourse.get(courseId) ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const availableMaterials = materials.filter((item) => !['processing', 'queued', 'failed'].includes(item.status ?? 'ready'))
  const allMaterialsSelected = availableMaterials.length > 0 && availableMaterials.every((item) => selectedIds.includes(item.id))

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function handleGeneratedProposal(result: GraphProposal) {
    proposalsByCourse.set(courseId, result)
    if (mounted.current) {
      setProposal(result)
      return
    }

    toast.showAction('La propuesta del grafo está lista para revisar.', 'Ver propuesta del grafo', () => {
      navigate(`/cursos/${courseId}/roadmap`, { state: { openGraphProposal: true } })
    })
  }

  async function generate(event: FormEvent) {
    event.preventDefault()

    setBusy(true)
    setError('')
    setProposal(null)
    proposalsByCourse.delete(courseId)
    const progressId = toast.showProgress('Generando propuesta del grafo…')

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

        await handleGeneratedProposal(result)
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

      await handleGeneratedProposal(result)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'No se pudo generar el grafo.'
      if (mounted.current) setError(message)
      else toast.showError(message)
    } finally {
      toast.dismiss(progressId)
      if (mounted.current) setBusy(false)
    }
  }

  async function apply() {
    if (!proposal) return

    setBusy(true)
    setError('')
    const progressId = toast.showProgress('Guardando conceptos…')

    try {
      await applyCourseGraph(courseId, proposal)
      proposalsByCourse.delete(courseId)
      await onApplied?.()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'No se pudo guardar el grafo.'
      setError(message)
      toast.showError(message)
    } finally {
      toast.dismiss(progressId)
      setBusy(false)
    }
  }


  return <section className="graph-proposal">
    <p>Selecciona materiales del curso o añade archivos. Revisa la propuesta antes de guardarla.</p>
    <form onSubmit={(event) => { void generate(event) }}>
      <fieldset className="graph-source-list">
        <legend>Archivos del curso</legend>
        {availableMaterials.length ? <>
          <button className="exam-select-all" type="button" onClick={() => setSelectedIds((ids) => {
              const availableIds = new Set(availableMaterials.map((item) => item.id))
              return !allMaterialsSelected
                ? [...new Set([...ids, ...availableIds])]
                : ids.filter((id) => !availableIds.has(id))
            })}>
            {allMaterialsSelected ? 'Quitar selección' : 'Seleccionar todos'}
          </button>
          {materials.map((material) => <label className="graph-source-option" key={material.id}><input type="checkbox" checked={selectedIds.includes(material.id)} disabled={['processing', 'queued', 'failed'].includes(material.status ?? 'ready')} onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, material.id] : ids.filter((id) => id !== material.id))} /><span><strong>{material.name}</strong><small>{material.status === 'ready' || !material.status ? 'Disponible' : material.status}</small></span></label>)}
        </> : <p className="graph-no-sources">No hay archivos disponibles. Puedes subir uno nuevo.</p>}
      </fieldset>
      <div className="graph-upload-control">
        <span className="graph-upload-title">Subir archivo nuevo</span>
        <div className="graph-upload-picker">
          <button type="button" className="secondary-button graph-upload-button" onClick={() => fileInput.current?.click()}>
            <Upload size={14} />
            Seleccionar archivo
          </button>
          <span className="graph-upload-filename">{uploadedFile?.name ?? 'Ningún archivo seleccionado'}</span>
        </div>
        <input ref={fileInput} className="graph-upload-input" type="file" accept={compatible_file_formats} hidden onChange={(event) => {
          const input = event.currentTarget
          const file = input.files?.[0]
          input.value = ''
          setProposal(null)
          setError('')
          setUploadedFile(null)
          if (!file) return

          let validationError = ''
          if (/\.pdf$/i.test(file.name)) {
            if (file.size > MAX_PDF_BYTES) validationError = 'Elige un archivo PDF de hasta 20 MiB.'
          } else if (!/\.(txt|md)$/i.test(file.name) || file.size > MAX_TEXT_BYTES) {
            validationError = 'Elige un archivo .txt o .md de hasta 800 KB, o un PDF de hasta 20 MiB.'
          }

          if (validationError) {
            setError(validationError)
            toast.showError(validationError)
            return
          }

          setUploadedFile(file)
          toast.showSuccess(`Archivo “${file.name}” seleccionado.`)
        }} />
      </div>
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
    {proposal && <div className="graph-proposal-review">
      <ModelFallbackNotice trace={proposal.modelTrace} />
      <h3>Propuesta: {proposal.nodes.length} conceptos y {proposal.edges.length} relaciones</h3>
      <ol>{proposal.nodes.map((node) => <li key={node.ref}><strong>{node.ref}: {node.label}</strong> — {node.description}</li>)}</ol>
      <h3>Dependencias propuestas</h3>
      <ol>{proposal.edges.map((edge, index) => <li key={`${edge.sourceRef}-${edge.targetRef}-${index}`}>{edge.sourceRef} → {edge.targetRef}: {edge.reason}</li>)}</ol>
      <button className="primary-button graph-save-button" type="button" disabled={busy} onClick={() => { void apply() }}>Guardar propuesta</button>
    </div>}
  </section>
}
