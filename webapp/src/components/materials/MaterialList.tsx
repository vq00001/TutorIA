import type { MaterialFile } from '../../types'
import { chooseIcon } from '../../styles/icons'

function sizeLabel(bytes: number) {
  return bytes >= 1_000_000
    ? `${(bytes / 1_000_000).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1000))} KB`
}


export function MaterialList({ materials, onRemove, }: {
  materials: Pick<MaterialFile, 'id' | 'name' | 'size' | 'addedAt' | 'status'>[]
  onRemove: (id: string) => void
}) {
  if (!materials.length) {
    return (
      <div className="empty-materials">
        <span>▤</span>
        <strong>Aún no hay materiales</strong>
        <p>
          Sube tus apuntes para tenerlos a mano en tus sesiones.
        </p>
      </div>
    )
  }


  return (
    <div className="material-list">
      {materials.map((material) => {
        const Icon = chooseIcon(material.name)

        return (
          <article className="material-row" key={material.id}>
            <Icon className="file-icon" />

            <div className="material-meta">
              <strong>{material.name}</strong>
              <small>
                {sizeLabel(material.size)} · Añadido el{' '}
                {material.addedAt.toLocaleDateString('es-CL')}
              </small>
            </div>

            <span className={`material-ready material-${material.status ?? 'ready'}`}>
              {{
                queued: 'En cola',
                processing: 'Procesando',
                ready: 'Listo',
                failed: 'Falló',
              }[material.status ?? 'ready']}
            </span>

            <button
              type="button"
              className="icon-button"
              aria-label={`Quitar ${material.name}`}
              onClick={() => onRemove(material.id)}
            >
              ×
            </button>
          </article>
        )
      })}
    </div>
  )
}
