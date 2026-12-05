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

export function getStudyConversation(courseId: string, sessionId: string) {
  const remembered = studyConversationsByCourse.get(courseId)?.get(sessionId)
  if (remembered) return remembered
  const stored = localStorage.getItem(`tutoria-study-conversation:${courseId}:${sessionId}`)
  if (stored) rememberStudyConversation(courseId, sessionId, stored)
  return stored ?? undefined
}

export function rememberStudyConversation(courseId: string, sessionId: string, conversationId: string) {
  let courseConversations = studyConversationsByCourse.get(courseId)
  if (!courseConversations) {
    courseConversations = new Map()
    studyConversationsByCourse.set(courseId, courseConversations)
  }
  courseConversations.set(sessionId, conversationId)
  localStorage.setItem(`tutoria-study-conversation:${courseId}:${sessionId}`, conversationId)
}

export function getStudyConversationIds(courseId: string) {
  return new Set(studyConversationsByCourse.get(courseId)?.values() ?? [])
}
