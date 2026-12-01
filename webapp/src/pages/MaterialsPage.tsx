import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'

import { MaterialDropzone } from '../components/materials/MaterialDropzone'
import { MaterialList } from '../components/materials/MaterialList'
import { PageHeading } from '../components/ui/PageHeading'
import { useAppData } from '../contexts/AppDataContext'
import { compatible_file_formats, isSupportedFile } from '../types'

export function MaterialsPage() {
  const { courseId } = useParams()
  const {
    status,
    courses,
    materialsByCourse,
    addMaterials,
    removeMaterial,
    refreshMaterials,
  } = useAppData()

  const [notice, setNotice] = useState('')

  const course = courses.find((item) => item.id === courseId)
  const materials = course ? materialsByCourse[course.id] ?? [] : []

  useEffect(() => {
    if (!course || !materials.some((material) => material.status === 'queued' || material.status === 'processing')) return
    const timer = window.setInterval(() => {
      void refreshMaterials(course.id).catch(() => {})
    }, 5000)
    return () => window.clearInterval(timer)
  }, [course, materials, refreshMaterials])

  async function upload(files: File[]) {
    if (!course) {
      return setNotice(
        'Crea o selecciona un curso antes de subir material.',
      )
    }

    const accepted = files.filter(isSupportedFile)

    if (!accepted.length) {
      return setNotice(`Por ahora solo se admiten archivos ${compatible_file_formats}.`)
    }

    try {
      const result = await addMaterials(course.id, accepted)

      setNotice(
        `${result.length} archivo(s) añadido(s) a ${course.name}.`,
      )
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudieron añadir los archivos.')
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
          {course ? (
            <MaterialDropzone
              onFiles={(files) => {
                void upload(files)
              }}
            />
          ) : (
            <div className="no-course-card">
              Aún no tienes cursos disponibles.
            </div>
          )}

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
                <p>Solo están disponibles en sesiones de este curso</p>
              </div>
            </div>

            <MaterialList
              materials={materials}
              onRemove={(id) => {
                if (course) {
                  void removeMaterial(course.id, id)
                }
              }}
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
            <small>Solo durante esta sesión de demo.</small>
          </section>
        </aside>
      </div>
    </div>
  )
}
