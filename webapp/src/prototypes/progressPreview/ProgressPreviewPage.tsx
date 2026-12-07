import { useMemo, useState, type ReactNode } from 'react'
import { PageHeading } from '../../components/ui/PageHeading'
import { useAppData } from '../../contexts/AppDataContext'
import { getRecentExamsForConcept, previewProgressData, summarizeProgress, type ConceptProgress, type MasteryLevel } from './progressPreviewData'
const COURSE_ID = 'course-progress-preview'
const levelLabels: Record<MasteryLevel, string> = { mastered: 'Dominado', developing: 'En desarrollo', reinforce: 'Por reforzar', unknown: 'Sin evaluar' }
function evidenceLabel(count: number): string { return count === 1 ? '1 evaluación' : count + ' evaluaciones' }
function formatDate(value: string): string { return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)) }

export function ProgressPreviewPage() {
  const { status, courses, loadError } = useAppData()
  const course = courses.find((item) => item.id === COURSE_ID)
  const summary = useMemo(() => summarizeProgress(previewProgressData.concepts), [])
  const [selectedConceptId, setSelectedConceptId] = useState('chain-rule')
  const selectedConcept = previewProgressData.concepts.find((concept) => concept.id === selectedConceptId)
  const relatedExams = useMemo(() => getRecentExamsForConcept(previewProgressData.recentExams, selectedConceptId), [selectedConceptId])
  const childrenByParent = useMemo(() => {
    const groups = new Map<string | null, ConceptProgress[]>()
    previewProgressData.concepts.forEach((concept) => {
      const group = groups.get(concept.parentId) ?? []
      group.push(concept)
      groups.set(concept.parentId, group)
    })
    return groups
  }, [])
  if (status === 'loading') return <div className="page-loading">Cargando vista de progreso…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar la vista. {loadError}</div>
  if (!course) return <div className="load-error">No se encontró el curso de muestra.</div>
  if (!selectedConcept) return <div className="load-error">No se encontró el concepto de muestra.</div>

  function renderTree(parentId: string | null): ReactNode {
    const children = childrenByParent.get(parentId) ?? []
    if (!children.length) return null
    return <ul className={parentId === null ? 'progress-tree' : 'progress-tree progress-tree-children'}>
      {children.map((concept) => (
        <li className="progress-tree-item" key={concept.id}>
          <button
            className={'progress-concept' + (selectedConceptId === concept.id ? ' progress-concept-selected' : '')}
            type="button"
            aria-pressed={selectedConceptId === concept.id}
            aria-label={concept.label + ': ' + levelLabels[concept.level]}
            onClick={() => setSelectedConceptId(concept.id)}
          >
            <span className={'progress-concept-dot progress-' + concept.level} aria-hidden="true" />
            <span className="progress-concept-copy">
              <span className="progress-concept-name">{concept.label}</span>
              <span className="progress-concept-meta">{concept.level === 'unknown' ? 'Todavía no evaluado' : evidenceLabel(concept.evidenceCount) + ' · dominio estimado ' + Math.round(concept.score * 100) + '%'}</span>
            </span>
            <span className={'progress-level progress-level-' + concept.level}>{levelLabels[concept.level]}</span>
          </button>
          {renderTree(concept.id)}
        </li>
      ))}
    </ul>
  }
  return (
    <section className="learning-progress-page" aria-label="Progreso del curso">
      <PageHeading eyebrow={course.name.toLocaleUpperCase('es-CL')} title="Tu progreso" description="Revisa el dominio de los conceptos evaluados en este curso." />
      <section className="progress-summary" aria-label="Resumen de dominio">
        <div><span><i className="summary-dot" />Conceptos evaluados</span><strong>{summary.evaluated}<small> de {summary.total}</small></strong></div>
        <div><span><i className="summary-dot summary-dot-mastered" />Dominados</span><strong>{summary.mastered}</strong></div>
        <div><span><i className="summary-dot summary-dot-reinforce" />Por reforzar</span><strong>{summary.reinforce}</strong></div>
      </section>
      <section className="progress-map-section" aria-labelledby="progress-map-title">
        <header className="progress-section-heading">
          <div><h2 id="progress-map-title">Mapa de dominio</h2><p>El estado se calcula a partir de resultados calificados.</p></div>
          <ul className="progress-legend" aria-label="Estados de dominio">
            {(Object.keys(levelLabels) as MasteryLevel[]).map((level) => <li key={level}><i className={'progress-legend-dot progress-' + level} aria-hidden="true" />{levelLabels[level]}</li>)}
          </ul>
        </header>
        <div className="progress-map-layout">
          <div className="progress-map" role="region" aria-label="Conceptos y relaciones de dependencia">{renderTree(null)}</div>
          <aside className="progress-concept-details" aria-live="polite" aria-labelledby="selected-concept-title">
            <span className="eyebrow">DETALLE DEL CONCEPTO</span>
            <h3 id="selected-concept-title">{selectedConcept.label}</h3>
            <span className={'progress-level progress-level-' + selectedConcept.level}>{levelLabels[selectedConcept.level]}</span>
            {selectedConcept.level === 'unknown' ? (
              <p className="progress-detail-empty">Aún no hay resultados calificados asociados a este concepto.</p>
            ) : (
              <>
                <div className="progress-detail-score">{Math.round(selectedConcept.score * 100)}% <small>dominio estimado</small></div>
                <div className="progress-detail-row"><span>Evidencia acumulada</span><strong>{evidenceLabel(selectedConcept.evidenceCount)}</strong></div>
                <div className="progress-detail-history">
                  <h4>Evaluaciones relacionadas</h4>
                  {relatedExams.length ? relatedExams.slice(0, 2).map((exam) => (
                    <div className="progress-detail-exam" key={exam.id}>
                      <span>{exam.title}</span>
                      <strong>{exam.score}%</strong>
                      <small>{formatDate(exam.completedAt)}</small>
                    </div>
                  )) : <p className="progress-detail-empty">No hay evaluaciones recientes asociadas.</p>}
                </div>
              </>
            )}
          </aside>
        </div>
      </section>
      <p className="progress-dependency-note"><strong>Dependencias:</strong> cada relación va desde el prerrequisito hacia el concepto que depende de él. Un concepto sin evidencia se muestra como “Sin evaluar”.</p>
      <section className="progress-exams-section" aria-labelledby="recent-exams-title">
        <header className="progress-section-heading"><div><h2 id="recent-exams-title">Exámenes recientes</h2><p>Resultados de muestra para esta vista previa.</p></div></header>
        <ol className="progress-exam-list">
          {previewProgressData.recentExams.map((exam) => (
            <li className="progress-exam-row" key={exam.id}>
              <span className="progress-exam-icon" aria-hidden="true">✓</span>
              <div className="progress-exam-copy"><h3>{exam.title}</h3><p>{formatDate(exam.completedAt)} · {exam.conceptsEvaluated} conceptos evaluados</p></div>
              <strong className="progress-exam-score">{exam.score}%</strong>
            </li>
          ))}
        </ol>
      </section>
    </section>
  )
}
