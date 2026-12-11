const studyConversationsByCourse = new Map<string, Map<string, string>>()

/**
 * API contract needed to preserve this association across page reloads:
 * GET /courses/{courseId}/study-sessions/{sessionId}/conversation
 * PUT /courses/{courseId}/study-sessions/{sessionId}/conversation
 */
export interface StudyConversationLinksApi {
  getConversation(courseId: string, sessionId: string): Promise<string | null>
  linkConversation(courseId: string, sessionId: string, conversationId: string): Promise<void>
}

/**
 * El backend reutiliza la sesión de estudio abierta (registra el tiempo), así que al
 * pasar de una clase a otra el sessionId puede repetirse: la conversación se asocia a
 * la sesión y a la clase, para que cada clase tenga su propio chat.
 */
const studyKey = (sessionId: string, lesson: string) => `${sessionId}:${encodeURIComponent(lesson)}`

export function getStudyConversation(courseId: string, sessionId: string, lesson: string) {
  const key = studyKey(sessionId, lesson)
  const remembered = studyConversationsByCourse.get(courseId)?.get(key)
  if (remembered) return remembered
  const stored = localStorage.getItem(`tutoria-study-conversation:${courseId}:${key}`)
  if (stored) rememberStudyConversation(courseId, sessionId, lesson, stored)
  return stored ?? undefined
}

export function rememberStudyConversation(
  courseId: string,
  sessionId: string,
  lesson: string,
  conversationId: string,
) {
  const key = studyKey(sessionId, lesson)
  let courseConversations = studyConversationsByCourse.get(courseId)
  if (!courseConversations) {
    courseConversations = new Map()
    studyConversationsByCourse.set(courseId, courseConversations)
  }
  courseConversations.set(key, conversationId)
  localStorage.setItem(`tutoria-study-conversation:${courseId}:${key}`, conversationId)
}

export function getStudyConversationIds(courseId: string) {
  return new Set(studyConversationsByCourse.get(courseId)?.values() ?? [])
}
