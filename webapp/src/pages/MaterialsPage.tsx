import { useEffect, useState } from 'react'
import { ArrowLeft, RefreshCw, X } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'

import { MaterialDropzone } from '../components/materials/MaterialDropzone'
import { MaterialList } from '../components/materials/MaterialList'
import { MarkdownContent } from '../components/chat/MarkdownContent'
import { canDeleteMaterial, uploaderLabel } from '../components/materials/materialPermissions'
import { PageHeading } from '../components/ui/PageHeading'
import { useAppData } from '../contexts/AppDataContext'
import { compatible_file_formats, isSupportedFile } from '../types'
import { getGeneratedMaterial, listGeneratedMaterials, type GeneratedMaterial, type GeneratedMaterialSummary } from '../services/databaseApi'
import { useToast } from '../contexts/ToastContext'

export function MaterialsPage() {
  const toast = useToast()
  const { courseId } = useParams()
  const {
    status,
    profile,
    courses,
    materialsByCourse,
    addMaterials,
    removeMaterial,
    refreshMaterials,
    getCourseMembers,
  } = useAppData()

  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [refreshError, setRefreshError] = useState('')
  const [refreshing, setRefreshing] = useState(true)
  const [verifiedCourseId, setVerifiedCourseId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [generatedMaterials, setGeneratedMaterials] = useState<GeneratedMaterialSummary[]>([])
  const [generatedError, setGeneratedError] = useState('')
  const [selectedGenerated, setSelectedGenerated] = useState<GeneratedMaterial | null>(null)
  const [generatedLoading, setGeneratedLoading] = useState(false)
  const [activeTab, setActiveTab] = useState<'files' | 'generated'>('files')

  const course = courses.find((item) => item.id === courseId)
  const materials = course ? materialsByCourse[course.id] ?? [] : []

  const activeCourseId = course?.id
  const hasPendingMaterials = materials.some(
    (material) => material.status === 'queued' || material.status === 'processing',
  )
  const permissionsReady = verifiedCourseId === activeCourseId && !refreshing && !refreshError
  const canUpload = permissionsReady && course?.status !== 'archived' &&
    (course?.myRole === 'coordinator' || course?.myRole === 'student')

  useEffect(() => {
    if (!activeCourseId) return

    let active = true
    setRefreshing(true)
    setVerifiedCourseId(null)
    setRefreshError('')

    Promise.all([
      refreshMaterials(activeCourseId),
      getCourseMembers(activeCourseId),
    ]).then(() => {
      if (active) setVerifiedCourseId(activeCourseId)
    }).catch((cause) => {
      if (active) {
        setRefreshError(
          cause instanceof Error
            ? cause.message
            : 'No se pudieron actualizar los materiales.',
        )
      }
    }).finally(() => {
      if (active) setRefreshing(false)
    })

    return () => { active = false }
  }, [activeCourseId, refreshMaterials, getCourseMembers, revision])

  useEffect(() => {
    if (!activeCourseId) return
    let active = true
    setGeneratedError('')
    void listGeneratedMaterials(activeCourseId).then((items) => {
      if (active) setGeneratedMaterials(items)
    }).catch((cause: unknown) => {
      if (active) setGeneratedError(cause instanceof Error ? cause.message : 'No se pudieron cargar los materiales generados.')
    })
    return () => { active = false }
  }, [activeCourseId, revision])

  async function openGeneratedMaterial(material: GeneratedMaterialSummary) {
    if (!course) return
    setGeneratedLoading(true)
    setGeneratedError('')
    try {
      setSelectedGenerated(await getGeneratedMaterial(course.id, material.id))
    } catch (cause) {
      setGeneratedError(cause instanceof Error ? cause.message : 'No se pudo abrir el material generado.')
    } finally {
      setGeneratedLoading(false)
    }
  }

  useEffect(() => {
    if (!selectedGenerated) return
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSelectedGenerated(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [selectedGenerated])

  useEffect(() => {
    if (!activeCourseId || !hasPendingMaterials || refreshing || busy || refreshError) {
      return
    }

    const timer = window.setTimeout(() => {
      void refreshMaterials(activeCourseId).catch((cause) => {
        setRefreshError(
          cause instanceof Error
            ? cause.message
            : 'No se pudieron actualizar los materiales.',
        )
      })
    }, 5000)

    return () => window.clearTimeout(timer)
  }, [
    activeCourseId,
    hasPendingMaterials,
    refreshing,
    busy,
    refreshError,
    refreshMaterials,
    materials,
  ])

  function refresh() {
    setRefreshing(true)
    setRevision((current) => current + 1)
  }

  async function upload(files: File[]) {
    if (!course || !canUpload || busy) {
      return
    }

    const accepted = files.filter(isSupportedFile)

    if (!accepted.length) {
      return setError(`Por ahora solo se admiten archivos ${compatible_file_formats}.`)
    }

    setBusy(true)
    setNotice('')
    setError('')
    const progressId = toast.showProgress(`Subiendo ${accepted.length} material${accepted.length === 1 ? '' : 'es'}…`)
    try {
      const result = await addMaterials(course.id, accepted)
      if (result.some((material) => material.status === 'failed')) {
        throw new Error('No se pudo procesar uno de los materiales.')
      }
      const pending = result.filter((material) => material.status === 'queued' || material.status === 'processing')
      if (pending.length) {
        toast.updateProgress(
          progressId,
          `Procesando ${pending.length}/${result.length} materiales…`,
          pending.map((material) => material.name).join(' · '),
        )
        void monitorUploadedMaterials(course.id, result, progressId)
      } else {
        toast.dismiss(progressId)
        toast.showSuccess(`${result.length} material${result.length === 1 ? '' : 'es'} listo${result.length === 1 ? '' : 's'}.`)
      }
      setNotice(
        `${result.length} archivo(s) añadido(s) a ${course.name}.`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudieron añadir los archivos.'
      setError(message)
      toast.dismiss(progressId)
      toast.showError(message)
    } finally {
      setBusy(false)
    }
  }

  async function monitorUploadedMaterials(courseId: string, uploaded: typeof materials, progressId: number) {
    const ids = new Set(uploaded.map((material) => material.id))
    const deadline = Date.now() + 15 * 60_000

    try {
      let pending = uploaded.filter((material) => material.status === 'queued' || material.status === 'processing')
      while (pending.length && Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000))
        const latest = await refreshMaterials(courseId)
        const batch = latest.filter((material) => ids.has(material.id))
        if (batch.length !== ids.size) {
          throw new Error('No se pudo comprobar el estado de todos los materiales.')
        }
        pending = batch.filter((material) => material.status === 'queued' || material.status === 'processing')
        if (batch.some((material) => material.status === 'failed')) {
          throw new Error('No se pudo procesar uno de los materiales.')
        }
        toast.updateProgress(
          progressId,
          `Procesando ${pending.length}/${uploaded.length} materiales…`,
          pending.map((material) => material.name).join(' · '),
        )
      }

      if (pending.length) throw new Error('Se agotó el plazo para procesar los materiales.')
      toast.dismiss(progressId)
      toast.showSuccess(`${uploaded.length} material${uploaded.length === 1 ? '' : 'es'} listo${uploaded.length === 1 ? '' : 's'}.`)
    } catch (cause) {
      toast.dismiss(progressId)
      toast.showError(cause instanceof Error ? cause.message : 'No se pudo completar el procesamiento de los materiales.')
    }
  }

  async function remove(id: string) {
    const material = materials.find((item) => item.id === id)
    if (!course || !material || busy || !permissionsReady ||
      !canDeleteMaterial(course, profile?.id, material.uploadedById)) return

    setBusy(true)
    setNotice('')
    setError('')
    try {
      await removeMaterial(course.id, id)
      setNotice('Material eliminado del curso.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo eliminar el material.')
    } finally {
      setBusy(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="page-loading">
        Cargando cursos y materiales…
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="load-error">
        No se pudieron cargar los materiales.
      </div>
    )
  }

  if (status === 'ready' && !course) {
    return <div className="load-error">No encontramos ese curso. <Link to="/">Volver a mis cursos</Link></div>
  }

  return (
    <div className="materials-page">
      <header className="materials-page-header roadmap-header">
        <div><span className="eyebrow">TU BIBLIOTECA DE ESTUDIO</span><h1>Materiales</h1><p>Consulta y organiza los apuntes de {course?.name ?? 'este curso'}.</p></div>
        {course && <Link className="roadmap-back-link" to={`/cursos/${course.id}`}><ArrowLeft size={15} /> Volver al curso</Link>}
      </header>

      <div className="materials-layout">
        <main>
          <div className="materials-tabs" role="tablist" aria-label="Tipo de material">
            <button type="button" role="tab" aria-selected={activeTab === 'files'} className={activeTab === 'files' ? 'materials-tab materials-tab-active' : 'materials-tab'} onClick={() => setActiveTab('files')}>
              Archivos agregados <span>{materials.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'generated'} className={activeTab === 'generated' ? 'materials-tab materials-tab-active' : 'materials-tab'} onClick={() => setActiveTab('generated')}>
              Materiales generados <span>{generatedMaterials.length}</span>
            </button>
          </div>

          {activeTab === 'files' && <>
          {canUpload ? (
            <MaterialDropzone
              disabled={busy}
              onFiles={(files) => {
                void upload(files)
              }}
            />
          ) : (
            <div className="no-course-card">
              {course?.status === 'archived' ? 'Curso archivado: materiales de solo lectura.' :
                refreshError ? 'No se pudo comprobar el acceso. Pulsa Actualizar.' : 'Actualizando acceso a los materiales…'}
            </div>
          )}

          <p className="shared-material-hint">Los archivos añadidos estarán disponibles para todos los miembros del curso.</p>
          {error && <p className="upload-notice" role="alert">{error}</p>}
          {notice && (
            <p className="upload-notice" role="status">
              ✓ {notice}
            </p>
          )}

          <section className="uploaded-section" role="tabpanel">
            <div className="section-title-row">
              <div>
                <h2>
                  Archivos de {course?.name ?? 'este curso'}{' '}
                  <span>{materials.length}</span>
                </h2>
              </div>
              <button type="button" className="course-settings-button" disabled={busy || refreshing} onClick={refresh}>
                <RefreshCw size={15} /> {refreshing ? 'Actualizando…' : 'Actualizar'}
              </button>
            </div>
            {refreshError && <p className="upload-notice" role="alert">{refreshError}</p>}

            <MaterialList
              materials={materials}
              onRemove={(id) => void remove(id)}
              busy={busy || refreshing}
              canRemove={(material) => Boolean(course && permissionsReady &&
                canDeleteMaterial(course, profile?.id, material.uploadedById))}
              getUploaderLabel={(material) =>
                uploaderLabel(course?.members ?? [], profile?.id, material.uploadedById)}
            />
          </section>
          </>}

          {activeTab === 'generated' && <section className="uploaded-section" role="tabpanel">
            {generatedError && <p className="upload-notice" role="alert">{generatedError}</p>}
            {generatedLoading && <p role="status">Cargando material…</p>}
            {!generatedMaterials.length && !generatedError && <p className="empty-materials">Aún no hay materiales generados para este curso.</p>}
            {!!generatedMaterials.length && <div className="material-list">
              {generatedMaterials.map((material) => (
                <article className="material-row" key={material.id}>
                  <div className="material-meta"><strong>{material.title}</strong><small>{material.type} · {new Date(material.createdAt).toLocaleDateString('es-CL')}</small></div>
                  <span className={`material-ready material-${material.status}`}>{material.status === 'active' ? 'Disponible' : material.status === 'invalidated' ? 'Invalidado' : 'Retirado'}</span>
                  <button type="button" className="secondary-button" disabled={generatedLoading || material.status !== 'active'} onClick={() => void openGeneratedMaterial(material)}>Abrir</button>
                </article>
              ))}
            </div>}
          </section>}
        </main>

        <aside className="materials-aside">
          <section className="materials-tip">
            <span className="eyebrow">UN CONSEJO</span>

            <h2>
              Mejores apuntes,
              <br />
              mejores sesiones
            </h2>

            <p>
              Agrega guías, resúmenes y apuntes de clase. Tu tutor podrá usar
              este material como contexto para ayudarte.
            </p>

            {course && (
              <Link to={`/cursos/${course.id}/chat`}>
                Ir al chat →
              </Link>
            )}
          </section>

          <section className="storage-card">
            <span>Almacenamiento</span>
            <strong>{materials.length} archivos</strong>
            <small>Compartidos entre los miembros del curso.</small>
          </section>
        </aside>
      </div>
      {selectedGenerated && <div className="material-modal-backdrop" onClick={() => setSelectedGenerated(null)}>
        <section className="material-modal" role="dialog" aria-modal="true" aria-labelledby="generated-material-title" onClick={(event) => event.stopPropagation()}>
          <button type="button" className="material-modal-close" aria-label="Cerrar material" onClick={() => setSelectedGenerated(null)}><X size={18} /></button>
          <h2 id="generated-material-title">{selectedGenerated.title}</h2>
          {typeof selectedGenerated.content.content_markdown === 'string'
            ? <MarkdownContent content={selectedGenerated.content.content_markdown} />
            : <pre style={{ whiteSpace: 'pre-wrap', font: 'inherit' }}>{JSON.stringify(selectedGenerated.content, null, 2)}</pre>}
        </section>
      </div>}
    </div>
  )
}
