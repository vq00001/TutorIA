import type { JsonApiResponse } from '../types'
import { authorizedFetch } from './authApi'
import { responseError } from './utils'

interface UploadResult {
  documentId: string | null
  duplicate: boolean
  existingDocumentId?: string | null
}

interface DocumentStatus {
  status: 'queued' | 'processing' | 'ready' | 'failed'
}

const PROCESSING_TIMEOUT_MS = 15 * 60_000
const STATUS_INTERVAL_MS = 1000

function documentsPath(courseId: string) {
  return `/api/v1/courses/${encodeURIComponent(courseId)}/documents`
}

export async function uploadCourseDocuments(courseId: string, files: File[]) {
  if (!files.length) return []

  const form = new FormData()
  for (const file of files) {
    if (!(file instanceof File)) throw new Error('Para subir materiales se necesita el archivo original.')
    const name = file.name.toLowerCase()
    const mimeType = name.endsWith('.pdf')
      ? 'application/pdf'
      : name.endsWith('.md')
        ? 'text/markdown'
        : 'text/plain'
    form.append('files', new File([file], file.name, { type: mimeType }))
  }

  const response = await authorizedFetch(documentsPath(courseId), {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: form,
  })
  if (!response.ok) {
    throw new Error(await responseError(response, 'No se pudieron subir los materiales.'))
  }
  const result = (await response.json()) as JsonApiResponse<UploadResult[]>
  if (!Array.isArray(result.data) || result.data.length !== files.length) {
    throw new Error('La subida devolvió un resultado inesperado.')
  }
  return result.data
}

export async function prepareChatAttachments(courseId: string, files: File[]): Promise<void> {
  if (!files.length) return

  const uploads = await uploadCourseDocuments(courseId, files)
  const pending = new Map<string, string>()
  for (const [index, upload] of uploads.entries()) {
    const name = files[index].name
    const id = upload.duplicate ? upload.existingDocumentId : upload.documentId
    if (!id) throw new Error(`No se pudo identificar el adjunto «${name}» en el curso.`)
    pending.set(id, name)
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), PROCESSING_TIMEOUT_MS)
  try {
    while (pending.size) {
      await Promise.all(Array.from(pending, async ([id, name]) => {
        const response = await authorizedFetch(
          `${documentsPath(courseId)}/${encodeURIComponent(id)}/status`,
          { cache: 'no-store', signal: controller.signal },
        )
        if (!response.ok) {
          throw new Error(`No se pudo comprobar el estado del adjunto «${name}».`)
        }
        const { data } = (await response.json()) as JsonApiResponse<DocumentStatus>
        if (data.status === 'failed') {
          throw new Error(`No se pudo procesar el adjunto «${name}».`)
        }
        if (data.status === 'ready') pending.delete(id)
      }))
      if (pending.size) {
        await new Promise((resolve) => setTimeout(resolve, STATUS_INTERVAL_MS))
        controller.signal.throwIfAborted()
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Se agotó el tiempo de espera para procesar los adjuntos.')
    }
    throw error
  } finally {
    clearTimeout(timeout)
    controller.abort()
  }
}
