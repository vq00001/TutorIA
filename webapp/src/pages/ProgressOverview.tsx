import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GraphologyExport, GraphologyEdgeExport, GraphologyNodeExport } from '../types'
import { KnowledgeGraph } from '../components/graph/KnowledgeGraph'
import { PageHeading } from '../components/ui/PageHeading'
import {
  getRecentExamsForConcept,
  summarizeProgress,
  type MasteryLevel,
  type ProgressViewData,
} from '../features/progress/progressData'

const levelLabels: Record<MasteryLevel, string> = {
  mastered: 'Dominado',
  developing: 'En desarrollo',
  reinforce: 'Por reforzar',
  unknown: 'Sin evaluar',
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value))
}

function graphNode(node: GraphologyExport['nodes'][number]): { id: string; label: string } {
  if (Array.isArray(node)) {
    const [id, attributes] = node as [string, Record<string, unknown>?]
    return { id: String(id), label: String(attributes?.label ?? id) }
  }
  const object = node as GraphologyNodeExport
  return { id: String(object.key), label: String(object.attributes?.label ?? object.key) }
}

function graphEdge(edge: GraphologyExport['edges'][number]): { source: string; target: string } {
  if (Array.isArray(edge)) {
    const [, source, target] = edge as [string, string, string]
    return { source: String(source), target: String(target) }
  }
  const object = edge as GraphologyEdgeExport
  return { source: String(object.source), target: String(object.target) }
}

export function ProgressOverview({
  courseName,
  data,
  graph,
  isPreview = false,
}: {
  courseName: string
  data: ProgressViewData
  graph: GraphologyExport
  isPreview?: boolean
}) {
  const initialId = data.concepts.find((concept) => concept.level === 'reinforce')?.id
    ?? data.concepts.find((concept) => concept.level !== 'unknown')?.id
    ?? data.concepts[0]?.id
    ?? ''
  const [selectedConceptId, setSelectedConceptId] = useState(initialId)
  const selectedConcept = data.concepts.find((concept) => concept.id === selectedConceptId)
  useEffect(() => {
    if (!selectedConcept && initialId) setSelectedConceptId(initialId)
  }, [initialId, selectedConcept])
  const summary = useMemo(() => summarizeProgress(data.concepts), [data])
  const relatedExams = useMemo(
    () => getRecentExamsForConcept(data.recentExams, selectedConceptId),
    [data, selectedConceptId],
  )
  const graphNodes = useMemo(() => graph.nodes.map(graphNode), [graph])
  const graphEdges = useMemo(() => graph.edges.map(graphEdge), [graph])
  const labelsById = useMemo(() => new Map(graphNodes.map((node) => [node.id, node.label])), [graphNodes])
  const prerequisites = graphEdges
    .filter((edge) => edge.target === selectedConceptId)
    .map((edge) => labelsById.get(edge.source))
    .filter((label): label is string => Boolean(label))
  const unlocks = graphEdges
    .filter((edge) => edge.source === selectedConceptId)
    .map((edge) => labelsById.get(edge.target))
    .filter((label): label is string => Boolean(label))
  const onNodeSelect = useCallback((id: string) => setSelectedConceptId(id), [])
  const nodeColors = useMemo(() => {
    const styles = getComputedStyle(document.documentElement)
    const colors: Record<MasteryLevel, string> = {
      mastered: styles.getPropertyValue('--green').trim() || '#40a02b',
      developing: styles.getPropertyValue('--blue').trim() || '#1e66f5',
      reinforce: styles.getPropertyValue('--yellow').trim() || '#df8e1d',
      unknown: styles.getPropertyValue('--text-faint').trim() || '#9ca0b0',
    }
    return Object.fromEntries(data.concepts.map((concept) => [concept.id, colors[concept.level]]))
  }, [data])

  return (
    <section className="learning-progress-page" aria-label="Progreso del curso">
      <PageHeading eyebrow={courseName.toLocaleUpperCase('es-CL')} title="Tu progreso" description="Revisa el dominio de los conceptos evaluados en este curso." />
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
          <div className="progress-map">
            {graph.nodes.length ? (
              <KnowledgeGraph
                data={graph}
                className="progress-map-graph"
                nodeColors={nodeColors}
                selectedNodeId={selectedConceptId}
                onNodeSelect={onNodeSelect}
              />
            ) : <p className="progress-detail-empty">Este curso aún no tiene conceptos en el mapa.</p>}
          </div>
          <aside className="progress-concept-details" aria-live="polite" aria-labelledby="selected-concept-title">
            <span className="eyebrow">DETALLE DEL CONCEPTO</span>
            {selectedConcept ? <>
              <label className="progress-concept-select-label" htmlFor="progress-concept-select">Concepto</label>
              <select id="progress-concept-select" value={selectedConcept.id} onChange={(event) => setSelectedConceptId(event.target.value)}>
                {data.concepts.map((concept) => <option key={concept.id} value={concept.id}>{concept.label}</option>)}
              </select>
              <h3 id="selected-concept-title">{selectedConcept.label}</h3>
              <span className={'progress-level progress-level-' + selectedConcept.level}>{levelLabels[selectedConcept.level]}</span>
              {selectedConcept.description && <p className="progress-concept-description">{selectedConcept.description}</p>}
              {selectedConcept.level === 'unknown' ? (
                <p className="progress-detail-empty">Aún no hay resultados calificados asociados a este concepto.</p>
              ) : <>
                <div className="progress-detail-score">{Math.round(selectedConcept.score * 100)}% <small>dominio estimado</small></div>
                <div className="progress-detail-row"><span>Evidencia acumulada</span><strong>{selectedConcept.evidenceCount === 1 ? '1 evidencia' : selectedConcept.evidenceCount + ' evidencias'}</strong></div>
              </>}
              {(prerequisites.length > 0 || unlocks.length > 0) && <div className="progress-detail-relations">
                {prerequisites.length > 0 && <p><strong>Depende de:</strong> {prerequisites.join(', ')}</p>}
                {unlocks.length > 0 && <p><strong>Habilita:</strong> {unlocks.join(', ')}</p>}
              </div>}
              <div className="progress-detail-history">
                <h4>Evaluaciones relacionadas</h4>
                {relatedExams.length ? relatedExams.slice(0, 2).map((exam) => (
                  <div className="progress-detail-exam" key={exam.id}>
                    <span>{exam.title}</span><strong>{exam.score}%</strong><small>{formatDate(exam.completedAt)}</small>
                  </div>
                )) : <p className="progress-detail-empty">No hay evaluaciones recientes asociadas.</p>}
              </div>
            </> : <p id="selected-concept-title" className="progress-detail-empty">No hay conceptos disponibles para mostrar.</p>}
          </aside>
        </div>
      </section>
      <p className="progress-dependency-note"><strong>Dependencias:</strong> las flechas van desde cada prerrequisito hacia el concepto que depende de él. Un concepto sin evidencia se muestra como “Sin evaluar”.</p>
      <section className="progress-exams-section" aria-labelledby="recent-exams-title">
        <header className="progress-section-heading"><div><h2 id="recent-exams-title">Exámenes recientes</h2><p>{isPreview ? 'Resultados de muestra para esta vista previa.' : 'Intentos calificados más recientes de este curso.'}</p></div></header>
        {data.recentExams.length ? <ol className="progress-exam-list">
          {data.recentExams.map((exam) => (
            <li className="progress-exam-row" key={exam.id}>
              <span className="progress-exam-icon" aria-hidden="true">✓</span>
              <div className="progress-exam-copy"><h3>{exam.title}</h3><p>{formatDate(exam.completedAt)} · {exam.conceptsEvaluated} conceptos evaluados</p></div>
              <strong className="progress-exam-score">{exam.score}%</strong>
            </li>
          ))}
        </ol> : <p className="progress-detail-empty">Todavía no hay exámenes calificados.</p>}
      </section>
    </section>
  )
}
