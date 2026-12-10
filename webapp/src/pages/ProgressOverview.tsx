import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { GraphologyExport, GraphologyEdgeExport, GraphologyNodeExport } from '../types'
import { KnowledgeGraph } from '../components/graph/KnowledgeGraph'
import { useTheme } from '../contexts/ThemeContext'
import { PageHeading } from '../components/ui/PageHeading'
import {
  getRecentExamsForConcept,
  hasLowEvidence,
  MIN_STABLE_EVIDENCE,
  summarizeProgress,
  type ConceptEvidence,
  type MasteryLevel,
  type ProgressViewData,
} from '../features/progress/progressData'

type EvidenceState =
  | { conceptId: string; state: 'loading' | 'error'; items: [] }
  | { conceptId: string; state: 'ready'; items: ConceptEvidence[] }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function evidenceNote(item: ConceptEvidence): string {
  if (item.countsForMastery) return 'Cuenta para tu dominio'
  if (item.attemptNo > 1) return 'Reintento: no cambia tu dominio'
  return 'Aún no cuenta: falta autoevaluar'
}

/** Símbolo por nivel: el estado se distingue sin depender solo del color. */
const levelMarks: Record<MasteryLevel, string> = {
  mastered: '✓',
  developing: '◐',
  reinforce: '!',
  unknown: '○',
}

const levelVars: Record<MasteryLevel, [string, string]> = {
  mastered: ['--green', '#40a02b'],
  developing: ['--blue', '#1e66f5'],
  reinforce: ['--yellow', '#df8e1d'],
  unknown: ['--text-faint', '#9ca0b0'],
}

type Palette = Record<MasteryLevel, string> & { label: string }

function readPalette(): Palette {
  const styles = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback
  return {
    ...(Object.fromEntries(
      (Object.keys(levelVars) as MasteryLevel[]).map((level) => [level, read(...levelVars[level])]),
    ) as Record<MasteryLevel, string>),
    label: read('--text', '#4c4f69'),
  }
}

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
  courseId,
  courseName,
  data,
  graph,
  isPreview = false,
  loadEvidence,
}: {
  courseId?: string
  courseName: string
  data: ProgressViewData
  graph: GraphologyExport
  isPreview?: boolean
  /** Carga el desempeño por intento del concepto; sin ella se usan los exámenes recientes. */
  loadEvidence?: (conceptId: string, signal: AbortSignal) => Promise<ConceptEvidence[]>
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
  const [evidence, setEvidence] = useState<EvidenceState | null>(null)
  useEffect(() => {
    if (!loadEvidence || !selectedConceptId) return
    const controller = new AbortController()
    setEvidence({ conceptId: selectedConceptId, state: 'loading', items: [] })
    loadEvidence(selectedConceptId, controller.signal)
      .then((items) => setEvidence({ conceptId: selectedConceptId, state: 'ready', items }))
      .catch(() => {
        if (!controller.signal.aborted) setEvidence({ conceptId: selectedConceptId, state: 'error', items: [] })
      })
    return () => controller.abort()
  }, [loadEvidence, selectedConceptId])
  const conceptEvidence = evidence?.conceptId === selectedConceptId ? evidence : null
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
  // El tema se aplica en un efecto del proveedor (padre), que corre después de este:
  // se leen las variables CSS en el cuadro siguiente.
  const { theme } = useTheme()
  const [palette, setPalette] = useState<Palette | null>(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setPalette(readPalette()))
    return () => cancelAnimationFrame(frame)
  }, [theme])
  const nodeColors = useMemo(
    () => (palette ? Object.fromEntries(data.concepts.map((concept) => [concept.id, palette[concept.level]])) : {}),
    [data, palette],
  )
  const nodeLabels = useMemo(
    () => Object.fromEntries(data.concepts.map((concept) => [concept.id, `${levelMarks[concept.level]} ${concept.label}`])),
    [data],
  )

  return (
    <section className="learning-progress-page" aria-label="Progreso del curso">
      <PageHeading eyebrow={courseName.toLocaleUpperCase('es-CL')} title="Tu progreso" description="Revisa el dominio de los conceptos evaluados en este curso." />
      <section className="progress-summary" aria-label="Resumen de dominio">
        <div className="progress-summary-main">
          <span>Dominio del curso</span>
          <strong>{summary.masteredPercent}%<small> · {summary.mastered} de {plural(summary.total, 'concepto dominado', 'conceptos dominados')}</small></strong>
          <small className="progress-summary-secondary">{summary.evaluated} de {summary.total} evaluados</small>
        </div>
        <div><span><i className="summary-dot summary-dot-developing" aria-hidden="true" />{levelLabels.developing}</span><strong>{summary.developing}</strong></div>
        <div><span><i className="summary-dot summary-dot-reinforce" aria-hidden="true" />{levelLabels.reinforce}</span><strong>{summary.reinforce}</strong></div>
        <div><span><i className="summary-dot summary-dot-unknown" aria-hidden="true" />{levelLabels.unknown}</span><strong>{summary.unknown}</strong></div>
      </section>
      {summary.lowEvidence > 0 && (
        <p className="progress-low-evidence-note">
          {plural(summary.lowEvidence, 'concepto tiene', 'conceptos tienen')} poca evidencia (menos de {MIN_STABLE_EVIDENCE} respuestas o todas de un mismo examen): su nivel puede cambiar con tu próximo examen.
        </p>
      )}
      <section className="progress-map-section" aria-labelledby="progress-map-title">
        <header className="progress-section-heading">
          <div><h2 id="progress-map-title">Mapa de dominio</h2><p>El estado se calcula a partir de resultados calificados.</p></div>
          <ul className="progress-legend" aria-label="Estados de dominio">
            {(Object.keys(levelLabels) as MasteryLevel[]).map((level) => <li key={level}><i className={'progress-legend-dot progress-' + level} aria-hidden="true" /><b aria-hidden="true">{levelMarks[level]}</b>{levelLabels[level]}</li>)}
            <li><i className="progress-legend-dot progress-selected" aria-hidden="true" />Concepto seleccionado (resaltado)</li>
            <li className="progress-legend-arrow">→ va del prerrequisito al concepto que depende de él</li>
          </ul>
        </header>
        <div className="progress-map-layout">
          <div className="progress-map">
            {graph.nodes.length ? (
              <KnowledgeGraph
                data={graph}
                className="progress-map-graph"
                nodeColors={nodeColors}
                nodeLabels={nodeLabels}
                labelColor={palette?.label}
                showLegend={false}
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
              <span className={'progress-level progress-level-' + selectedConcept.level}>{levelMarks[selectedConcept.level]} {levelLabels[selectedConcept.level]}</span>
              {selectedConcept.description && <p className="progress-concept-description">{selectedConcept.description}</p>}
              {selectedConcept.level === 'unknown' ? (
                <p className="progress-detail-empty">Aún no hay resultados calificados asociados a este concepto.</p>
              ) : <>
                <div className="progress-detail-score">{Math.round(selectedConcept.score * 100)}% <small>dominio estimado</small></div>
                <div className="progress-detail-row"><span>Evidencia acumulada</span><strong>{plural(selectedConcept.evidenceCount, 'respuesta', 'respuestas')}</strong></div>
                {hasLowEvidence(selectedConcept) && (
                  <p className="progress-low-evidence-note">
                    Evidencia baja: {selectedConcept.evidenceExamCount === 1 && selectedConcept.evidenceCount >= MIN_STABLE_EVIDENCE ? 'todas las respuestas vienen de un mismo examen' : `menos de ${MIN_STABLE_EVIDENCE} respuestas`}. Practica con otro examen para confirmar tu nivel.
                  </p>
                )}
              </>}
              {(prerequisites.length > 0 || unlocks.length > 0) && <div className="progress-detail-relations">
                {prerequisites.length > 0 && <p><strong>Depende de:</strong> {prerequisites.join(', ')}</p>}
                {unlocks.length > 0 && <p><strong>Habilita:</strong> {unlocks.join(', ')}</p>}
              </div>}
              <div className="progress-detail-history">
                <h4>Tu desempeño en este concepto</h4>
                {selectedConcept.retiredEvidenceCount > 0 && (
                  <p className="progress-retired-note">
                    {plural(selectedConcept.retiredEvidenceCount, 'respuesta proviene', 'respuestas provienen')} de exámenes retirados: siguen contando para tu dominio, pero ya no se pueden revisar.
                  </p>
                )}
                {loadEvidence ? (
                  conceptEvidence?.state === 'loading' || !conceptEvidence ? (
                    <p className="progress-detail-empty" role="status">Cargando…</p>
                  ) : conceptEvidence.state === 'error' ? (
                    <p className="progress-detail-empty" role="alert">No se pudo cargar el detalle de este concepto.</p>
                  ) : conceptEvidence.items.length ? conceptEvidence.items.slice(0, 4).map((item) => (
                    <div className="progress-detail-exam" key={item.attemptId}>
                      <span>{item.examTitle}{item.attemptNo > 1 ? ` (intento ${item.attemptNo})` : ''}</span>
                      <strong>{item.correct} de {item.total}</strong>
                      <small>{formatDate(item.submittedAt)} · {evidenceNote(item)}</small>
                    </div>
                  )) : <p className="progress-detail-empty">No hay preguntas autocorregidas de este concepto en tus exámenes vigentes.</p>
                ) : relatedExams.length ? relatedExams.slice(0, 2).map((exam) => (
                  <div className="progress-detail-exam" key={exam.id}>
                    <span>{exam.title}</span><strong>{exam.score === null ? '—' : `${exam.score}%`}</strong><small>{formatDate(exam.completedAt)}</small>
                  </div>
                )) : <p className="progress-detail-empty">No hay evaluaciones recientes asociadas.</p>}
              </div>
            </> : <p id="selected-concept-title" className="progress-detail-empty">No hay conceptos disponibles para mostrar.</p>}
          </aside>
        </div>
      </section>
      <section className="progress-exams-section" aria-labelledby="recent-exams-title">
        <header className="progress-section-heading"><div><h2 id="recent-exams-title">Exámenes recientes</h2><p>{isPreview ? 'Resultados de muestra para esta vista previa.' : 'Tus entregas más recientes en este curso. Solo el primer intento calificado de cada examen cambia tu dominio.'}</p></div></header>
        {data.recentExams.length ? <ol className="progress-exam-list">
          {data.recentExams.map((exam) => {
            const pending = exam.status === 'needs_review'
            const attemptPath = courseId ? `/cursos/${courseId}/examen/${exam.examId}?attempt=${exam.id}` : null
            return (
              <li className={'progress-exam-row' + (pending ? ' is-pending' : '')} key={exam.id}>
                <span className="progress-exam-icon" aria-hidden="true">{pending ? '✎' : '✓'}</span>
                <div className="progress-exam-copy">
                  <h3>{attemptPath ? <Link to={attemptPath}>{exam.title}</Link> : exam.title}</h3>
                  <p>
                    {formatDate(exam.completedAt)} · {plural(exam.conceptsEvaluated, 'concepto evaluado', 'conceptos evaluados')}
                    {pending ? ' · Falta autoevaluar' : !exam.countsForMastery ? ' · Reintento: no cambia tu dominio' : ''}
                  </p>
                </div>
                <strong className="progress-exam-score">{exam.score === null ? '—' : `${exam.score}%`}</strong>
              </li>
            )
          })}
        </ol> : <p className="progress-detail-empty">Todavía no hay exámenes entregados.</p>}
      </section>
    </section>
  )
}
