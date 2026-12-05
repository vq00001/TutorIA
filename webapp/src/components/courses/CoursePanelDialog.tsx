import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  titleId: string
  onClose: () => void
  busy?: boolean
  children: ReactNode
}

function isBackdropClick(dialog: HTMLDialogElement, x: number, y: number) {
  const bounds = dialog.getBoundingClientRect()
  return x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom
}

export function CoursePanelDialog({ titleId, onClose, busy = false, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pointerStartedOutside = useRef(false)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="course-settings-panel invitation-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onPointerDown={(event) => {
        pointerStartedOutside.current = event.target === event.currentTarget &&
          isBackdropClick(event.currentTarget, event.clientX, event.clientY)
      }}
      onClick={(event) => {
        const startedOutside = pointerStartedOutside.current
        pointerStartedOutside.current = false
        if (busy || !startedOutside || event.target !== event.currentTarget) return

        if (isBackdropClick(event.currentTarget, event.clientX, event.clientY)) {
          onClose()
        }
      }}
    >
      {children}
    </dialog>
  )
}
