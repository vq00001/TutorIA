import type {
  ChatMessageDto,
  ConversationSummaryDto,
  Course,
  CourseInvitation,
  CourseMember,
  CourseMemberUpdate,
  DashboardSummary,
  GraphologyExport,
  InvitationDecision,
  InvitationResult,
  JsonApiResponse,
  MaterialDto,
  MessageDto,
  ModelTrace,
  NewCourse,
  StudentProfile,
} from '../types'
import { authorizedFetch } from './authApi'
import { uploadCourseDocuments } from './documentApi'
import { responseError } from './utils'
import { iterateConversationMessagePages } from './conversationApi'

const API_BASE_URL = '/api/v1'
export const CHAT_HISTORY_LIMIT = 8

export interface GraphProposal {
  schemaVersion: number
  model: string
  modelTrace?: ModelTrace[]
  inputs: { sourceId: string; title: string; fragmentCount: number }[]
  parameters: { targetConcepts: number | null; includePrerequisites: boolean }
  stages: { extraction: string; consolidation: string; prerequisites: string }
  nodes: { ref: string; label: string; description: string; sources: unknown[] }[]
  edges: { sourceRef: string; targetRef: string; reason: string }[]
  merges: { fromLabels: string[]; toRef: string; reason: string }[]
}

export interface StudySession {
  id: string
  courseId: string
  startedAt: string
  lastHeartbeatAt: string
  endedAt: string | null
  activeSeconds: number
}

export interface GeneratedMaterialSummary {
  id: string
  courseId: string
  generationId: string
  title: string
  type: 'summary' | 'flashcards' | 'explanation'
  status: 'active' | 'invalidated' | 'redacted'
  schemaVersion: number
  createdAt: string
}

export interface GeneratedMaterial extends GeneratedMaterialSummary {
  content: Record<string, unknown>
}

export interface ConceptProgress {
  concept_id: string
  label: string
  evidence_count: number
  score: number
  level: string
}

export interface LearningGoal {
  id: string
  title: string
  status: string
  target_date: string | null
  concept_ids: string[]
  created_at: string
}

type LearningGoalResponse = Omit<LearningGoal, 'target_date' | 'concept_ids' | 'created_at'> & {
  targetDate?: string | null
  target_date?: string | null
  conceptIds?: string[]
  concept_ids?: string[]
  createdAt?: string
  created_at?: string
}

export async function listLearningGoals(courseId: string): Promise<LearningGoal[]> {
  const response = await request<JsonApiResponse<LearningGoalResponse[]>>(
    `/courses/${encodeURIComponent(courseId)}/learning-goals`, 'No se pudieron cargar los objetivos.',
  )
  return response.data.map((goal) => ({
    id: goal.id,
    title: goal.title,
    status: goal.status,
    target_date: goal.targetDate ?? goal.target_date ?? null,
    concept_ids: goal.conceptIds ?? goal.concept_ids ?? [],
    created_at: goal.createdAt ?? goal.created_at ?? '',
  }))
}

export async function createLearningGoal(courseId: string, input: { title: string; conceptIds: string[]; targetDate: string | null }): Promise<string> {
  const response = await request<JsonApiResponse<{ id: string }>>(
    `/courses/${encodeURIComponent(courseId)}/learning-goals`, 'No se pudo crear el objetivo.',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
  )
  return response.data.id
}

export async function updateLearningGoalStatus(courseId: string, goalId: string, status: 'completed' | 'archived'): Promise<void> {
  await request<JsonApiResponse<{ id: string }>>(
    `/courses/${encodeURIComponent(courseId)}/learning-goals/${encodeURIComponent(goalId)}`,
    'No se pudo actualizar el objetivo.',
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) },
  )
}

export interface LearningGapInput {
  results: { conceptId: string; correct: number; total: number }[]
  threshold?: number
}

export interface LearningGapResult {
  userId: string
  courseId: string
  weak: { conceptId: string; correct: number; total: number }[]
  newNodes: { ref: string; label: string; description: string; status: 'hypothesis' }[]
  recommendations: { targetConceptId: string; existingConceptId: string | null; newNodeRef: string | null; kind: 'new' | 'existing'; reason: string; status: 'hypothesis' }[]
  discarded: number
}

export interface AcceptedLearningGapsInput {
  newNodes: { ref: string; label: string; description: string }[]
  recommendations: { targetConceptId: string; existingConceptId: string | null; newNodeRef: string | null; reason: string }[]
}

export interface PersonalizedLearningGraph {
  nodes: { key: string; attributes: { id: string; label: string; description: string }; origin: 'course' | 'personal' }[]
  edges: { key: string; source: string; target: string }[]
  recommendations: { id: string; source: string; target: string; kind: 'existing' | 'new'; reason: string }[]
  studyOrder: { nodeId: string; origin: 'course' | 'personal' }[] | null
  studyOrderError: 'PREREQUISITE_CYCLE' | null
}

export async function previewLearningGaps(courseId: string, input: LearningGapInput): Promise<LearningGapResult> {
  const response = await request<JsonApiResponse<LearningGapResult>>(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/learning-gaps/preview`,
    'No se pudieron detectar brechas de aprendizaje.',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
  )
  return response.data
}

export async function acceptLearningGaps(courseId: string, input: AcceptedLearningGapsInput): Promise<{ personalNodeIdsByRef: Record<string, string>; recommendationIds: string[] }> {
  const response = await request<JsonApiResponse<{ personalNodeIdsByRef: Record<string, string>; recommendationIds: string[] }>>(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/learning-gaps/accept`,
    'No se pudieron guardar las brechas aceptadas.',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
  )
  return response.data
}

export async function getAcceptedLearningGaps(courseId: string): Promise<{ nodes: { id: string; label: string; description: string }[]; recommendations: { id: string; targetConceptId: string; existingConceptId: string | null; personalNodeId: string | null; reason: string }[] }> {
  const response = await request<JsonApiResponse<{ nodes: { id: string; label: string; description: string }[]; recommendations: { id: string; targetConceptId: string; existingConceptId: string | null; personalNodeId: string | null; reason: string }[] }>>(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/learning-gaps/accepted`, 'No se pudieron cargar las brechas aceptadas.',
  )
  return response.data
}

export async function getPersonalizedGraph(courseId: string): Promise<PersonalizedLearningGraph> {
  const response = await request<JsonApiResponse<PersonalizedLearningGraph>>(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/personalized`, 'No se pudo cargar el plan personalizado.',
  )
  return response.data
}

export async function getCourseProgress(courseId: string): Promise<ConceptProgress[]> {
  const response = await request<JsonApiResponse<ConceptProgress[]>>(
    `/courses/${encodeURIComponent(courseId)}/progress`,
    'No se pudo obtener el progreso del curso.',
  )
  return response.data
}

interface GeneratedMaterialPage {
  data: GeneratedMaterialSummary[]
  nextCursor: { beforeCreatedAt: string; beforeId: string } | null
}

export async function listGeneratedMaterials(courseId: string): Promise<GeneratedMaterialSummary[]> {
  const materials: GeneratedMaterialSummary[] = []
  let cursor: GeneratedMaterialPage['nextCursor'] = null
  do {
    const query = new URLSearchParams({ limit: '50' })
    if (cursor) {
      query.set('beforeCreatedAt', cursor.beforeCreatedAt)
      query.set('beforeId', cursor.beforeId)
    }
    const page = await request<GeneratedMaterialPage>(
      `/courses/${encodeURIComponent(courseId)}/materials?${query}`,
      'No se pudieron obtener los materiales generados.',
    )
    materials.push(...page.data)
    cursor = page.nextCursor
  } while (cursor)
  return materials
}

export async function getGeneratedMaterial(courseId: string, materialId: string): Promise<GeneratedMaterial> {
  const response = await request<JsonApiResponse<GeneratedMaterial>>(
    `/courses/${encodeURIComponent(courseId)}/materials/${encodeURIComponent(materialId)}`,
    'No se pudo obtener el material generado.',
  )
  return response.data
}

export async function listStudySessions(courseId: string): Promise<StudySession[]> {
  const response = await request<JsonApiResponse<StudySession[]>>(
    `/courses/${encodeURIComponent(courseId)}/study-sessions?limit=100`,
    'No se pudo cargar el progreso de estudio.',
  )
  return response.data
}

export async function startStudySession(courseId: string): Promise<StudySession> {
  const response = await request<JsonApiResponse<StudySession>>(
    `/courses/${encodeURIComponent(courseId)}/study-sessions`,
    'No se pudo iniciar la sesión de estudio.', { method: 'POST' },
  )
  return response.data
}

export async function getStudySession(courseId: string, sessionId: string): Promise<StudySession> {
  const response = await request<JsonApiResponse<StudySession>>(
    `/courses/${encodeURIComponent(courseId)}/study-sessions/${encodeURIComponent(sessionId)}`,
    'No se pudo consultar la sesión de estudio.',
  )
  return response.data
}

export async function updateStudySession(courseId: string, sessionId: string, action: 'heartbeat' | 'finish'): Promise<StudySession> {
  const response = await request<JsonApiResponse<StudySession>>(
    `/courses/${encodeURIComponent(courseId)}/study-sessions/${encodeURIComponent(sessionId)}/${action}`,
    'No se pudo actualizar la sesión de estudio.', { method: 'POST' },
  )
  return response.data
}

export async function previewCourseGraph(courseId: string, documentIds: string[], sources: { sourceId: string; title: string; text: string }[], targetConcepts: number | null): Promise<GraphProposal> {
  const response = await request<JsonApiResponse<GraphProposal>>(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/preview`,
    'No se pudo generar la propuesta del grafo.',
    {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        documentIds, sources,
        targetConcepts, includePrerequisites: true,
      })
    },
  )
  return response.data
}

export async function previewCourseGraphPdf(
  courseId: string,
  file: File,
  targetConcepts: number | null,
): Promise<GraphProposal> {
  const form = new FormData()
  form.append('file', file)
  if (targetConcepts !== null) form.append('targetConcepts', String(targetConcepts))
  const response = await request<JsonApiResponse<GraphProposal>>(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/preview-pdf`,
    'No se pudo generar la propuesta del grafo.',
    { method: 'POST', body: form },
  )
  return response.data
}

export async function applyCourseGraph(courseId: string, proposal: GraphProposal): Promise<void> {
  await request(
    `/courses/${encodeURIComponent(courseId)}/knowledge-graph/apply`,
    'No se pudo guardar el grafo.',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(proposal) },
  )
}

/** Adapter boundary between the UI DTOs and the backend API contract. */
export interface TutorIADataApi {
  getStudentProfile(): Promise<JsonApiResponse<StudentProfile>>
  updateStudentProfile(displayName: string): Promise<JsonApiResponse<StudentProfile>>
  getDashboardSummary(): Promise<JsonApiResponse<DashboardSummary>>
  getCourses(): Promise<JsonApiResponse<Course[]>>
  getCourse(courseId: string): Promise<JsonApiResponse<Course>>
  createCourse(course: NewCourse): Promise<JsonApiResponse<Course>>
  updateCourse(courseId: string, course: NewCourse, rowVersion: number): Promise<JsonApiResponse<Course>>
  deleteCourse(courseId: string): Promise<JsonApiResponse<{ requestId: string; status: string }>>
  inviteCourseMember(courseId: string, email: string): Promise<void>
  getInvitations(): Promise<JsonApiResponse<CourseInvitation[]>>
  respondToInvitation(invitationId: string, decision: InvitationDecision): Promise<JsonApiResponse<InvitationResult>>
  getCourseMembers(courseId: string): Promise<JsonApiResponse<CourseMember[]>>
  updateCourseMember(courseId: string, userId: string, update: CourseMemberUpdate): Promise<void>
  leaveCourse(courseId: string): Promise<void>
  getCourseMaterials(courseId: string): Promise<JsonApiResponse<MaterialDto[]>>
  getCourseMessages(courseId: string): Promise<JsonApiResponse<ChatMessageDto[]>>
  getCourseConversations(courseId: string): Promise<JsonApiResponse<ConversationSummaryDto[]>>
  startConversation(courseId: string): Promise<JsonApiResponse<ConversationSummaryDto>>
  getCourseGraph(courseId: string): Promise<JsonApiResponse<GraphologyExport>>
  createCourseMaterials(courseId: string, files: File[]): Promise<JsonApiResponse<MaterialDto[]>>
  deleteCourseMaterial(courseId: string, materialId: string): Promise<JsonApiResponse<{ deleted: boolean }>>
}

interface ApiUser {
  id: string
  nickname: string
  email: string
  displayName: string
  role?: string
}

interface ApiDocument {
  id: string
  courseId: string
  name: string
  size: number
  uploadedAt: string
  uploadedById: string
  status: 'queued' | 'processing' | 'ready' | 'failed'
}

interface DocumentPage {
  data: ApiDocument[]
  nextCursor: { afterCreatedAt: string; afterId: string } | null
}

interface ApiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  inReplyTo?: string | null
  sourceDocuments: import('../types').SourceDocumentDto[] | null
  modelTrace?: ModelTrace[]
}

interface ConversationPage {
  data: ConversationSummaryDto[]
  nextCursor: { beforeUpdatedAt: string; beforeId: string } | null
}

interface ApiDashboardSummary {
  studyHours: number
  studyHoursPeriod: string
  studyHoursByDay: number[]
  masteredConcepts?: number
}

function courseDto(course: Course): Course {
  return {
    ...course,
    subject: course.subject || 'General',
    progress: Math.max(0, Math.min(100, Math.round(Number(course.progress) || 0))),
    masteredConcepts: Number(course.masteredConcepts) || 0,
    totalConcepts: Number(course.totalConcepts) || 0,
    color: course.color || 'mauve',
    icon: course.icon || 'book',
    nextTopic: course.nextTopic || 'Por descubrir',
    lastActivity: course.lastActivity || 'Sin actividad',
  }
}

async function checkedRequest(
  path: string,
  fallback: string,
  init?: RequestInit
): Promise<Response> {
  const response = await authorizedFetch(`${API_BASE_URL}${path}`, init)
  if (!response.ok) throw new Error(await responseError(response, fallback))
  return response
}

async function request<T>(
  path: string,
  fallback: string,
  init?: RequestInit
): Promise<T> {
  const response = await checkedRequest(path, fallback, init)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

function asMaterial(document: ApiDocument): MaterialDto {
  return {
    id: document.id,
    courseId: document.courseId,
    name: document.name,
    size: document.size,
    addedAt: document.uploadedAt,
    uploadedById: document.uploadedById,
    status: document.status,
  }
}

function asChatMessage(message: ApiMessage, conversationId?: string): ChatMessageDto {
  return {
    id: message.id,
    conversationId,
    role: message.role,
    createdAt: message.createdAt,
    parts: [{ type: 'markdown', content: message.content }],
    sourceDocuments: message.sourceDocuments ?? [],
    modelTrace: message.modelTrace ?? [],
  }
}

export const databaseApi: TutorIADataApi = {
  async getStudentProfile() {
    const response = await request<JsonApiResponse<ApiUser>>(
      '/users/me', 'No se pudo obtener la información del usuario.',
    )
    return { data: { ...response.data, role: response.data.role ?? 'member' } }
  },

  async updateStudentProfile(displayName) {
    const response = await request<JsonApiResponse<ApiUser>>(
      '/users/me', 'No se pudo actualizar el perfil.',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName }) },
    )
    return { data: { ...response.data, role: response.data.role ?? 'member' } }
  },

  async getDashboardSummary() {
    const response = await request<JsonApiResponse<ApiDashboardSummary>>(
      '/dashboard/summary', 'No se pudo obtener el resumen del dashboard.',
    )
    return {
      data: {
        ...response.data,
        streakDays: 0,
        masteredConcepts: Number(response.data.masteredConcepts) || 0,
        // Sin historial de dominio aún: la variación no se calcula.
        masteredConceptsChange: 0,
        roadmapStep: 0,
        roadmapTotal: 0,
        nextSessionMinutes: 0,
        nextCourseId: '',
      }
    }
  },

  async getCourses() {
    const response = await request<JsonApiResponse<Course[]>>(
      '/courses?page=1&pageSize=100', 'No se pudieron obtener los cursos.',
    )
    return { data: response.data.map(courseDto).reverse() }
  },

  async getCourse(courseId) {
    const response = await request<JsonApiResponse<Course>>(
      `/courses/${encodeURIComponent(courseId)}`, 'No se pudo obtener el curso.',
    )
    return { data: courseDto(response.data) }
  },

  async createCourse(input) {
    const response = await request<JsonApiResponse<Course>>('/courses', 'No se pudo crear el curso.', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    return { data: courseDto(response.data) }
  },

  async updateCourse(courseId, input, rowVersion) {
    const response = await request<JsonApiResponse<Course>>(
      `/courses/${encodeURIComponent(courseId)}`, 'No se pudo actualizar el curso.', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, rowVersion }),
    },
    )
    return { data: courseDto(response.data) }
  },

  async deleteCourse(courseId) {
    return request<JsonApiResponse<{ requestId: string; status: string }>>(
      `/courses/${encodeURIComponent(courseId)}`, 'No se pudo solicitar la eliminación del curso.',
      { method: 'DELETE' },
    )
  },

  async inviteCourseMember(courseId, email) {
    // The API intentionally returns an empty 202 for both known and unknown emails.
    await checkedRequest(
      `/courses/${encodeURIComponent(courseId)}/invitations`,
      'No se pudo solicitar la invitación.',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim().toLowerCase() }) },
    )
  },

  async getInvitations() {
    return request<JsonApiResponse<CourseInvitation[]>>(
      '/invitations', 'No se pudieron obtener las invitaciones.',
    )
  },

  async respondToInvitation(invitationId, decision) {
    return request<JsonApiResponse<InvitationResult>>(
      `/invitations/${encodeURIComponent(invitationId)}`,
      'No se pudo responder a la invitación.',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }) },
    )
  },

  async getCourseMembers(courseId) {
    return request<JsonApiResponse<CourseMember[]>>(
      `/courses/${encodeURIComponent(courseId)}/members`,
      'No se pudieron obtener los miembros del curso.',
    )
  },

  async updateCourseMember(courseId, userId, update) {
    await checkedRequest(
      `/courses/${encodeURIComponent(courseId)}/members/${encodeURIComponent(userId)}`,
      'No se pudo actualizar la membresía.',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update) },
    )
  },

  async leaveCourse(courseId) {
    await checkedRequest(
      `/courses/${encodeURIComponent(courseId)}/leave`,
      'No se pudo abandonar el curso.',
      { method: 'POST' },
    )
  },

  async getCourseMaterials(courseId) {
    const documents: ApiDocument[] = []
    let cursor: DocumentPage['nextCursor'] = null
    do {
      const query = new URLSearchParams({ limit: '100' })
      if (cursor) {
        query.set('afterCreatedAt', cursor.afterCreatedAt)
        query.set('afterId', cursor.afterId)
      }
      const page: DocumentPage = await request<DocumentPage>(
        `/courses/${encodeURIComponent(courseId)}/documents?${query}`,
        'No se pudieron obtener los materiales.',
      )
      documents.push(...page.data)
      cursor = page.nextCursor
    } while (cursor)
    return { data: documents.map(asMaterial) }
  },

  async getCourseMessages(courseId) {
    const conversations: ConversationSummaryDto[] = []
    let cursor: ConversationPage['nextCursor'] = null

    // Obtener todas las conversaciones mediante paginación
    do {
      const query = new URLSearchParams({ limit: '100' })

      if (cursor) {
        query.set('beforeUpdatedAt', cursor.beforeUpdatedAt)
        query.set('beforeId', cursor.beforeId)
      }

      const page: ConversationPage = await request<ConversationPage>(
        `/courses/${encodeURIComponent(courseId)}/conversations?${query}`,
        'No se pudieron obtener las conversaciones.',
      )

      conversations.push(...page.data)
      cursor = page.nextCursor
    } while (cursor)

    // Obtener todos los mensajes de cada conversación
    const histories = await Promise.all(
      conversations.map(async (conversation) => {
        const messages: ApiMessage[] = []

        for await (const page of iterateConversationMessagePages(
          courseId,
          conversation.id,
        )) {
          messages.push(...page)
        }

        return messages.map((message) =>
          asChatMessage(message, conversation.id)
        )
      })
    )

    return { data: histories.flat() }
  },

  async getCourseConversations(courseId) {
    const response = await request<ConversationPage>(
      `/courses/${encodeURIComponent(courseId)}/conversations?limit=${CHAT_HISTORY_LIMIT}`,
      'No se pudieron obtener las conversaciones.',
    )

    return { data: response.data }
  },

  async startConversation(courseId) {
    return request<JsonApiResponse<ConversationSummaryDto>>(
      `/courses/${encodeURIComponent(courseId)}/conversations/start`,
      'No se pudo iniciar una conversación.',
      { method: 'POST' },
    )
  },

  async getCourseGraph(courseId) {
    const response = await request<JsonApiResponse<GraphologyExport>>(
      `/courses/${encodeURIComponent(courseId)}/knowledge-graph`, 'No se pudo obtener el mapa de conceptos.',
    )
    return { data: { nodes: response.data.nodes, edges: response.data.edges, attributes: response.data.attributes } }
  },

  async createCourseMaterials(courseId, files) {
    const uploads = await uploadCourseDocuments(courseId, files)
    const ids = uploads.flatMap(({ documentId, duplicate }) => (
      !duplicate && documentId ? [documentId] : []
    ))
    const documents = await Promise.all(ids.map(async (id) => {
      const response = await request<JsonApiResponse<ApiDocument>>(
        `/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(id)}`,
        'No se pudo obtener el material subido.',
      )
      return asMaterial(response.data)
    }))
    return { data: documents }
  },

  async deleteCourseMaterial(courseId, materialId) {
    await request<void>(
      `/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(materialId)}`,
      'No se pudo eliminar el material.', { method: 'DELETE' },
    )
    return { data: { deleted: true } }
  },
}
