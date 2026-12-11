import { LoaderCircle, Trash2 } from 'lucide-react'
import type { MaterialFile } from '../../types'
import { chooseIcon } from '../../styles/icons'

type ListedMaterial = Pick<MaterialFile, 'id' | 'name' | 'size' | 'addedAt' | 'status'>
  & Partial<Pick<MaterialFile, 'uploadedById'>>

interface Props {
  materials: ListedMaterial[]
  onRemove: (id: string) => void
  canRemove?: (material: ListedMaterial) => boolean
  getUploaderLabel?: (material: ListedMaterial) => string
  busy?: boolean
}

const STATUS_LABELS = {
  queued: 'En cola',
  processing: 'Procesando',
  ready: 'Listo',
  failed: 'Falló',
}

function sizeLabel(bytes: number) {
  return bytes >= 1_000_000
    ? `${(bytes / 1_000_000).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1000))} KB`
}

export function MaterialList({ materials, onRemove, canRemove, getUploaderLabel, busy }: Props) {
  if (!materials.length) {
    return (
      <div className="empty-materials">
        <span>▤</span>
        <strong>Aún no hay materiales</strong>
        <p>Sube tus apuntes para tenerlos a mano en tus sesiones.</p>
      </div>
    )
  }

  return (
    <div className="material-list">
      {materials.map((material) => {
        const Icon = chooseIcon(material.name)
        const status = material.status ?? 'ready'

        return (
          <article className="material-row" key={material.id}>
            <Icon className="file-icon" />
            <div className="material-meta">
              <strong>{material.name}</strong>
              <small>
                {sizeLabel(material.size)} · Añadido el {material.addedAt.toLocaleDateString('es-CL')}
              </small>
              {getUploaderLabel && <small>Subido por {getUploaderLabel(material)}</small>}
            </div>
            <span className={`material-ready material-${status}`}>
              {(status === 'queued' || status === 'processing') && <LoaderCircle className="material-processing-spinner" size={14} aria-hidden="true" />}
              {STATUS_LABELS[status]}
            </span>
            {(!canRemove || canRemove(material)) && (
              <button
                type="button"
                className="icon-button"
                aria-label={`Quitar ${material.name}`}
                disabled={busy}
                onClick={() => onRemove(material.id)}
              >
                <Trash2 size={15} />
              </button>
            )}
          </article>
        )
      })}
    </div>
  )
}
