import { useEffect, useState } from 'react'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'

import { MaterialDropzone } from '../components/materials/MaterialDropzone'
import { MaterialList } from '../components/materials/MaterialList'
import { canDeleteMaterial, uploaderLabel } from '../components/materials/materialPermissions'
import { PageHeading } from '../components/ui/PageHeading'
import { useAppData } from '../contexts/AppDataContext'
import { compatible_file_formats, isSupportedFile } from '../types'

export function MaterialsPage() {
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
      if (active) setRefreshError(cause instanceof Error ? cause.message : 'No se pudieron actualizar los materiales.')
    }).finally(() => {
      if (active) setRefreshing(false)
    })
    return () => { active = false }
  }, [activeCourseId, refreshMaterials, getCourseMembers, revision])

  useEffect(() => {
    if (!activeCourseId || !hasPendingMaterials || refreshing || busy || refreshError) return
    const timer = window.setTimeout(() => {
      void refreshMaterials(activeCourseId).catch((cause) => {
        setRefreshError(cause instanceof Error ? cause.message : 'No se pudieron actualizar los materiales.')
      })
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [activeCourseId, materials, hasPendingMaterials, refreshing, busy, refreshError, refreshMaterials])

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
    try {
      const result = await addMaterials(course.id, accepted)

      setNotice(
        `${result.length} archivo(s) añadido(s) a ${course.name}.`,
      )
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No se pudieron añadir los archivos.')
    } finally {
      setBusy(false)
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
      <div className="page-breadcrumb"><Link to={`/cursos/${course?.id ?? ''}`}><ArrowLeft size={14} /> Volver al curso</Link><span>/</span><span>Materiales</span></div>

      <PageHeading
        eyebrow="TU BIBLIOTECA DE ESTUDIO"
        title={course ? `Materiales de ${course.name}` : 'Materiales del curso'}
        description="Consulta y organiza los apuntes de este curso."
      />

      <div className="materials-layout">
        <main>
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

          <section className="uploaded-section">
            <div className="section-title-row">
              <div>
                <h2>
                  Archivos de {course?.name ?? 'este curso'}{' '}
                  <span>{materials.length}</span>
                </h2>
                <p>Materiales compartidos con los miembros del curso</p>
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
    </div>
  )
}
