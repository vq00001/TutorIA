import { useEffect, useMemo, useRef, useState } from 'react'
import Graph from 'graphology'
import Sigma from 'sigma'
import { EdgeArrowProgram } from 'sigma/rendering'
import type { GraphologyEdgeExport, GraphologyExport, GraphologyNodeExport } from '../../types'
import { useTheme } from '../../contexts/ThemeContext'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
type ChatPalette = Record<'mauve' | 'green' | 'blue' | 'peach' | 'yellow' | 'red' | 'teal' | 'sky' | 'lavender' | 'surface' | 'text' | 'border', string>

function readChatPalette(): ChatPalette {
  const styles = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback
  return {
    mauve: read('--mauve', '#8839ef'), green: read('--green', '#40a02b'),
    blue: read('--blue', '#1e66f5'), peach: read('--peach', '#fe640b'),
    yellow: read('--yellow', '#df8e1d'), red: read('--red', '#d20f39'),
    teal: read('--teal', '#179299'), sky: read('--sky', '#04a5e5'),
    lavender: read('--lavender', '#7287fd'), surface: read('--surface', '#ffffff'),
    text: read('--text', '#303446'), border: read('--border-strong', '#ccd0da'),
  }
}

function colorRgb(color: string): [number, number, number] | null {
  const hex = color.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1]
  if (hex) {
    const expanded = hex.length === 3 ? [...hex].map((part) => part + part).join('') : hex
    return [0, 2, 4].map((index) => Number.parseInt(expanded.slice(index, index + 2), 16)) as [number, number, number]
  }
  const rgb = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null
}

const COLOR_LABELS: Record<string, string> = {
  mauve: 'Morado', purple: 'Morado', violet: 'Morado', lavender: 'Morado',
  green: 'Verde', teal: 'Turquesa', blue: 'Azul', sky: 'Azul',
  peach: 'Naranjo', orange: 'Naranjo', yellow: 'Amarillo', red: 'Rojo',
}
const COLOR_ALIASES: Record<string, keyof ChatPalette> = {
  purple: 'mauve', violet: 'mauve', lavender: 'mauve', orange: 'peach',
  cyan: 'sky', aqua: 'teal', turquoise: 'teal',
}

function mapChatColor(value: unknown, palette: ChatPalette, fallback: string) {
  if (typeof value !== 'string' || !value.trim()) return { color: fallback, label: 'Conceptos' }
  const normalized = value.trim().toLowerCase().replace(/^var\(--([\w-]+)\)$/, '$1').replace(/^--/, '')
  const paletteName = COLOR_ALIASES[normalized] ?? normalized as keyof ChatPalette
  if (palette[paletteName]) {
    return { color: palette[paletteName], label: COLOR_LABELS[normalized] ?? COLOR_LABELS[paletteName] ?? 'Conceptos' }
  }

  const source = colorRgb(value)
  if (!source) return { color: fallback, label: 'Conceptos' }
  const choices = (['mauve', 'green', 'blue', 'peach', 'yellow', 'red', 'teal', 'sky', 'lavender'] as const)
    .map((name) => ({ color: palette[name], label: COLOR_LABELS[name], rgb: colorRgb(palette[name]) }))
    .filter((item): item is { color: string; label: string; rgb: [number, number, number] } => item.rgb !== null)
  const nearest = choices.sort((a, b) => {
    const distance = (rgb: [number, number, number]) => rgb.reduce((sum, channel, index) => sum + (channel - source[index]) ** 2, 0)
    return distance(a.rgb) - distance(b.rgb)
  })[0]
  return nearest ? { color: nearest.color, label: nearest.label } : { color: fallback, label: 'Conceptos' }
}

function nodeAppearance(attributes: Record<string, unknown>, palette: ChatPalette) {
  const rawStatus = attributes.status ?? attributes.state ?? attributes.masteryLevel ?? attributes.mastery_level ?? attributes.level
  const status = typeof rawStatus === 'string' ? rawStatus.toLowerCase().replace(/[\s-]+/g, '_') : ''
  const statuses: Record<string, { color: string; label: string }> = {
    mastered: { color: palette.green, label: 'Dominado' }, completed: { color: palette.green, label: 'Dominado' },
    in_progress: { color: palette.blue, label: 'En progreso' }, learning: { color: palette.blue, label: 'En progreso' },
    partial: { color: palette.yellow, label: 'En progreso' }, at_risk: { color: palette.red, label: 'Necesita repaso' },
    struggling: { color: palette.red, label: 'Necesita repaso' },
    upcoming: { color: palette.peach, label: 'Pendiente' }, not_started: { color: palette.peach, label: 'Pendiente' },
    pending: { color: palette.peach, label: 'Pendiente' }, locked: { color: palette.peach, label: 'Pendiente' },
  }
  if (statuses[status]) return statuses[status]
  return mapChatColor(attributes.color, palette, palette.mauve)
}

function nodeLegend(data: GraphologyExport, palette: ChatPalette) {
  const entries = new Map<string, { label: string; color: string }>()
  data.nodes.forEach((node) => {
    const tuple = Array.isArray(node) ? node as [string, Record<string, unknown>?] : undefined
    const object = node as GraphologyNodeExport
    const appearance = nodeAppearance(record(tuple?.[1] ?? object.attributes), palette)
    entries.set(`${appearance.label}:${appearance.color}`, appearance)
  })
  return [...entries.values()]
}

function edgeLegend(data: GraphologyExport, palette: ChatPalette) {
  const entries = new Map<string, { label: string; color: string }>()
  data.edges.forEach((edge) => {
    const tuple = Array.isArray(edge) ? edge as [string, string, string, Record<string, unknown>?] : undefined
    const object = edge as GraphologyEdgeExport
    const attributes = record(tuple?.[3] ?? object.attributes)
    const mapped = mapChatColor(attributes.color, palette, palette.border)
    const appearance = {
      color: mapped.color,
      label: attributes.color ? `Relación · ${mapped.label.toLowerCase()}` : 'Relaciones',
    }
    entries.set(`${appearance.label}:${appearance.color}`, appearance)
  })
  if (!entries.size) entries.set(`Relaciones:${palette.border}`, { label: 'Relaciones', color: palette.border })
  return [...entries.values()]
}

/** Reusable Sigma renderer. Placement and data fetching belong to the parent page. */
export function KnowledgeGraph({ data, className = '', variant = 'default' }: { data: GraphologyExport; className?: string; variant?: 'default' | 'chat' }) {
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const { theme } = useTheme()
  const [palette, setPalette] = useState<ChatPalette | null>(() => variant === 'chat' ? readChatPalette() : null)
  useEffect(() => {
    if (variant !== 'chat') {
      setPalette(null)
      return
    }
    const updatePalette = () => setPalette(readChatPalette())
    updatePalette()
    const observer = new MutationObserver(updatePalette)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [theme, variant])
  const labels = useMemo(() => {
    const nodes = data.nodes.length
    const edges = data.edges.length
    return { nodes, edges }
  }, [data])
  const legend = useMemo(() => palette ? nodeLegend(data, palette) : [], [data, palette])
  const relationsLegend = useMemo(() => palette ? edgeLegend(data, palette) : [], [data, palette])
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
        const appearance = palette ? nodeAppearance(attrs, palette) : null
        graph.addNode(key, {
          ...attrs,
          label: String(attrs.label ?? key),
          x: Number(attrs.x ?? .5 + Math.cos(angle) * .35),
          y: Number(attrs.y ?? .5 + Math.sin(angle) * .35),
          size: Number(attrs.size ?? 12),
          color: appearance?.color ?? String(attrs.color ?? '#8839ef'),
          ...(palette ? { labelColor: palette.text } : {}),
        })
      })
      data.edges.forEach((edge, index) => {
        const tuple = Array.isArray(edge) ? edge as [string, string, string, Record<string, unknown>?] : undefined
        const object = edge as GraphologyEdgeExport
        const source = String(tuple?.[1] ?? object.source); const target = String(tuple?.[2] ?? object.target)
        const key = String(tuple?.[0] ?? object.key ?? `edge-${index}`); const attrs = record(tuple?.[3] ?? object.attributes)
        if (graph.hasNode(source) && graph.hasNode(target)) graph.addEdgeWithKey(key, source, target, palette
          ? { ...attrs, size: Number(attrs.size ?? 1.5), color: mapChatColor(attrs.color, palette, palette.border).color }
          : { size: Number(attrs.size ?? 1.5), color: String(attrs.color ?? '#ccd0da'), ...attrs })
      })
      renderer = new Sigma(graph, container, {
        renderEdgeLabels: false,
        defaultNodeColor: '#8839ef',
        defaultEdgeColor: '#ccd0da',
        defaultEdgeType: 'arrow',
        edgeProgramClasses: { arrow: EdgeArrowProgram },
        edgeReducer: (_edge, attributes) => ({ ...attributes, type: 'arrow' }),
        labelColor: palette ? { attribute: 'labelColor', color: palette.text } : { color: getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#4c4f69' },
        labelSize: 12,
        labelWeight: '500',
        stagePadding: 34,
        ...(palette ? {
          defaultDrawNodeHover: (context, node, settings) => {
            if (!node.label) return
            const textSize = settings.labelSize
            context.save()
            context.font = `${settings.labelWeight} ${textSize}px ${settings.labelFont}`
            const padding = 6
            const height = textSize + padding * 2
            const width = context.measureText(node.label).width + node.size + padding * 3
            context.fillStyle = palette.surface
            context.shadowColor = 'rgba(0, 0, 0, 0.25)'
            context.shadowBlur = 8
            context.beginPath()
            context.roundRect(node.x - node.size - padding, node.y - height / 2, width, height, height / 2)
            context.fill()
            context.shadowBlur = 0
            context.fillStyle = palette.text
            context.fillText(node.label, node.x + node.size + 3, node.y + textSize / 3)
            context.restore()
          },
        } : {}),
      })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo cargar el grafo.') }
    return () => renderer?.kill()
  }, [data, palette])
  return <div className={`knowledge-graph ${variant === 'chat' ? 'knowledge-graph-chat' : ''} ${className}`}>
    <div className="graph-legend" aria-label="Leyenda del grafo">
      {variant === 'chat' ? <>
        {legend.map((entry) => <span key={`${entry.label}-${entry.color}`}><i className="graph-legend-node" style={{ backgroundColor: entry.color }} />{entry.label}</span>)}
        {relationsLegend.map((entry) => <span key={`${entry.label}-${entry.color}`}><i className="graph-legend-edge" style={{ backgroundColor: entry.color }} />{entry.label}</span>)}
        <span className="graph-legend-direction">Las flechas indican relaciones dirigidas</span>
      </> : <>
        <span><i className="graph-legend-node" />Concepto <b>{labels.nodes}</b></span>
        <span><i className="graph-legend-edge" />Relación entre conceptos <b>{labels.edges}</b></span>
        <span className="graph-legend-direction">Las flechas indican relaciones dirigidas</span>
      </>}
    </div>
    <div className="graph-canvas" ref={ref} />
    {error && <div className="graph-error">No se pudo representar el grafo. {error}</div>}
  </div>
}
