
import { useRef, useState, type DragEvent } from 'react'
import { compatible_file_formats } from '../../types'

export function MaterialDropzone({
  onFiles,
  disabled = false,
}: {
  onFiles: (files: File[]) => void
  disabled?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  function send(files: FileList | null) {
    if (files && !disabled) {
      onFiles(Array.from(files))
    }
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)

    send(event.dataTransfer.files)
  }

  return (
    <div
      className={`dropzone ${dragging ? 'dropzone-active' : ''}`}
      onDragOver={(event) => {
        event.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      <input
        ref={input}
        type="file"
        accept={compatible_file_formats}
        multiple
        disabled={disabled}
        className="visually-hidden"
        onChange={(event) => {
          send(event.target.files)
          event.currentTarget.value = ''
        }}
      />

      <div className="dropzone-icon">
        ↑
      </div>

      <h2>Arrastra tus apuntes aquí</h2>

      <p>
        o selecciónalos desde tu dispositivo
      </p>

      <button
        type="button"
        className="secondary-button"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        Elegir archivos
      </button>

    </div>
  )
}
