import { useEffect, useMemo, useRef, useState } from 'react'
import Graph from 'graphology'
import Sigma from 'sigma'
import { EdgeArrowProgram } from 'sigma/rendering'
import type { GraphologyEdgeExport, GraphologyExport, GraphologyNodeExport } from '../../types'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
const DEFAULT_NODE_COLOR = '#8839ef'
// Referencia estable: un `{}` por defecto cambiaría en cada render.
const NO_NODE_COLORS: Record<string, string> = {}
type GraphStyle = { nodeColors: Record<string, string>; selectedNodeId?: string; onNodeSelect?: (nodeId: string) => void }
/** Reusable Sigma renderer. Placement and data fetching belong to the parent page. */
export function KnowledgeGraph({
  data,
  className = '',
  nodeColors = NO_NODE_COLORS,
  selectedNodeId,
  onNodeSelect,
}: {
  data: GraphologyExport
  className?: string
  nodeColors?: Record<string, string>
  selectedNodeId?: string
  onNodeSelect?: (nodeId: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<Sigma | undefined>(undefined)
  // Colores y selección se aplican con el reducer para no recrear Sigma (zoom, pan, WebGL).
  const styleRef = useRef<GraphStyle>({ nodeColors, selectedNodeId, onNodeSelect })
  const [error, setError] = useState('')
  const labels = useMemo(() => {
    const nodes = data.nodes.length
    const edges = data.edges.length
    return { nodes, edges }
  }, [data])
  useEffect(() => {
    const container = ref.current
    if (!container) return
    let renderer: Sigma | undefined
    try {
      setError('')
      const graph = new Graph({ type: 'directed', multi: true })
      data.nodes.forEach((node, index) => {
        const tuple = Array.isArray(node) ? node as [string, Record<string, unknown>?] : undefined
        const object = node as GraphologyNodeExport
        const key = String(tuple?.[0] ?? object.key)
        const attrs = record(tuple?.[1] ?? object.attributes)
        const angle = 2 * Math.PI * index / Math.max(data.nodes.length, 1)
        graph.addNode(key, { ...attrs, label: String(attrs.label ?? key), x: Number(attrs.x ?? .5 + Math.cos(angle) * .35), y: Number(attrs.y ?? .5 + Math.sin(angle) * .35), size: Number(attrs.size ?? 12), color: String(attrs.color ?? DEFAULT_NODE_COLOR) })
      })
      data.edges.forEach((edge, index) => {
        const tuple = Array.isArray(edge) ? edge as [string, string, string, Record<string, unknown>?] : undefined
        const object = edge as GraphologyEdgeExport
        const source = String(tuple?.[1] ?? object.source); const target = String(tuple?.[2] ?? object.target)
        const key = String(tuple?.[0] ?? object.key ?? `edge-${index}`); const attrs = record(tuple?.[3] ?? object.attributes)
        if (graph.hasNode(source) && graph.hasNode(target)) graph.addEdgeWithKey(key, source, target, { size: Number(attrs.size ?? 1.5), color: String(attrs.color ?? '#ccd0da'), ...attrs })
      })
      renderer = new Sigma(graph, container, {
        renderEdgeLabels: false,
        defaultNodeColor: DEFAULT_NODE_COLOR,
        defaultEdgeColor: '#ccd0da',
        defaultEdgeType: 'arrow',
        edgeProgramClasses: { arrow: EdgeArrowProgram },
        edgeReducer: (_edge, attributes) => ({ ...attributes, type: 'arrow' }),
        labelColor: { color: getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#4c4f69' },
        labelSize: 12,
        labelWeight: '500',
        stagePadding: 34,
        nodeReducer: (node, attributes) => {
          const style = styleRef.current
          return {
            ...attributes,
            color: style.nodeColors[node] ?? String(attributes.color ?? DEFAULT_NODE_COLOR),
            size: Number(attributes.size ?? 12) + (node === style.selectedNodeId ? 4 : 0),
          }
        },
      })
      renderer.on('clickNode', ({ node }) => styleRef.current.onNodeSelect?.(node))
      rendererRef.current = renderer
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo cargar el grafo.') }
    return () => {
      renderer?.kill()
      if (rendererRef.current === renderer) rendererRef.current = undefined
    }
  }, [data])
  useEffect(() => {
    styleRef.current = { nodeColors, selectedNodeId, onNodeSelect }
    rendererRef.current?.refresh()
  }, [nodeColors, selectedNodeId, onNodeSelect])
  return <div className={`knowledge-graph ${className}`}><div className="graph-legend" aria-label="Leyenda del grafo"><span><i className="graph-legend-node" />Concepto <b>{labels.nodes}</b></span><span><i className="graph-legend-edge" />Relación entre conceptos <b>{labels.edges}</b></span><span className="graph-legend-direction">Las flechas indican relaciones dirigidas</span></div><div className="graph-canvas" ref={ref} />{error && <div className="graph-error">No se pudo representar el grafo. {error}</div>}</div>
}
