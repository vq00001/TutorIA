
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import {
  databaseApi,
  type TutorIADataApi,
} from '../services/databaseApi'

import { prepareChatAttachments } from '../services/documentApi'
import { sendPrompt as requestPrompt, uploadPromptFiles, waitForAssistant } from '../services/llmApi'
import { prepareCourseMaterials } from '../services/courseMaterials'

import type {
  ChatMessage,
  ChatMessageDto,
  ConversationSummaryDto,
  Course,
  CourseInvitation,
  CourseMember,
  CourseMemberUpdate,
  InvitationDecision,
  InvitationResult,
  DashboardSummary,
  GraphologyExport,
  MaterialDto,
  MaterialFile,
  MessageDto,
  NewCourse,
  StudentProfile,
} from '../types'

// Types

type LoadStatus = 'loading' | 'ready' | 'error'

interface AppDataContextValue {
  status: LoadStatus
  profile: StudentProfile | null
  updateProfile: (displayName: string) => Promise<void>
  summary: DashboardSummary | null
  courses: Course[]

  materialsByCourse: Record<string, MaterialFile[]>
  messagesByCourse: Record<string, ChatMessage[]>
  conversationsByCourse: Record<string, ConversationSummaryDto[]>
  graphsByCourse: Record<string, GraphologyExport>

  loadError: string | null

  sendPrompt: (courseId: string, content: string, files?: File[], conversationId?: string, lessonContext?: string) => Promise<void>
  createConversation: (courseId: string) => Promise<ConversationSummaryDto>

  addCourse: (course: NewCourse, files?: File[]) => Promise<Course>
  updateCourse: (courseId: string, course: NewCourse) => Promise<Course>
  removeCourse: (courseId: string) => Promise<void>

  addMaterials: (courseId: string, files: File[]) => Promise<MaterialFile[]>
  removeMaterial: (courseId: string, materialId: string) => Promise<void>
  refreshMaterials: (courseId: string) => Promise<MaterialFile[]>
  inviteCourseMember: (courseId: string, email: string) => Promise<void>
  getInvitations: () => Promise<CourseInvitation[]>
  respondToInvitation: (invitationId: string, decision: InvitationDecision) => Promise<InvitationResult>
  loadJoinedCourse: (courseId: string) => Promise<void>
  getCourseMembers: (courseId: string) => Promise<CourseMember[]>
  updateCourseMember: (courseId: string, userId: string, update: CourseMemberUpdate) => Promise<void>
  leaveCourse: (courseId: string) => Promise<void>
  refreshGraph: (courseId: string) => Promise<void>
}

// Context

const AppDataContext = createContext<AppDataContextValue | null>(null)

// Adapters

const adaptMaterial = (dto: MaterialDto): MaterialFile => ({
  ...dto,
  addedAt: new Date(dto.addedAt),
})

const adaptMessage = (dto: ChatMessageDto): ChatMessage => ({
  ...dto,
  createdAt: new Date(dto.createdAt),
})

const adaptAssistantMessage = (dto: MessageDto): ChatMessage => ({
  id: dto.id,
  role: dto.role,
  createdAt: new Date(dto.createdAt),
  parts: [{ type: 'markdown', content: dto.content }],
  sourceDocuments: dto.sourceDocuments ?? [],
  modelTrace: dto.modelTrace ?? [],
})

// Provider

/**
 * Loads typed JSON records once, then exposes page-ready maps keyed by course id.
 */
export function AppDataProvider({
  children,
  api = databaseApi,
}: {
  children: ReactNode
  api?: TutorIADataApi
}) {
  // State

  const [status, setStatus] = useState<LoadStatus>('loading')
  const [profile, setProfile] = useState<StudentProfile | null>(null)
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [courses, setCourses] = useState<Course[]>([])

  const [materialsByCourse, setMaterialsByCourse] = useState<
    Record<string, MaterialFile[]>
  >({})

  const [messagesByCourse, setMessagesByCourse] = useState<
    Record<string, ChatMessage[]>
  >({})
  const [conversationsByCourse, setConversationsByCourse] = useState<Record<string, ConversationSummaryDto[]>>({})

  const [graphsByCourse, setGraphsByCourse] = useState<
    Record<string, GraphologyExport>
  >({})

  const [loadError, setLoadError] = useState<string | null>(null)
  const [conversationByCourse, setConversationByCourse] = useState<Record<string, string>>({})

  const courseCleanup = useRef({
    pendingCleanup: new Set<string>(),
    cleanupInFlight: new Map<string, Promise<void>>(),
  })

  const cleanupCourse = useCallback((courseId: string) => {
    const creation = courseCleanup.current
    const inFlight = creation.cleanupInFlight.get(courseId)
    if (inFlight) return inFlight

    const cleanup = Promise.resolve()
      .then(() => api.deleteCourse(courseId))
      .then(() => { creation.pendingCleanup.delete(courseId) })
      .finally(() => { creation.cleanupInFlight.delete(courseId) })
    creation.cleanupInFlight.set(courseId, cleanup)
    return cleanup
  }, [api])

  // Initial data loading

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const [
          profileResponse,
          summaryResponse,
          coursesResponse,
        ] = await Promise.all([
          api.getStudentProfile(),
          api.getDashboardSummary(),
          api.getCourses(),
        ])

        const loaded = await Promise.all(
          coursesResponse.data.map(async (course) => {
            const [materials, chat, conversations, graph] = await Promise.all([
              api.getCourseMaterials(course.id),
              api.getCourseMessages(course.id),
              api.getCourseConversations(course.id),
              api.getCourseGraph(course.id),
            ])

            return {
              id: course.id,
              materials: materials.data.map(adaptMaterial),
              messages: chat.data.map(adaptMessage),
              conversations: conversations.data,
              graph: graph.data,
            }
          })
        )

        if (!active) return

        setProfile(profileResponse.data)
        setSummary(summaryResponse.data)
        setCourses(coursesResponse.data)

        setMaterialsByCourse(
          Object.fromEntries(
            loaded.map((item) => [item.id, item.materials])
          )
        )

        setMessagesByCourse(
          Object.fromEntries(
            loaded.map((item) => [item.id, item.messages])
          )
        )
        setConversationsByCourse(Object.fromEntries(loaded.map((item) => [item.id, item.conversations])))

        setGraphsByCourse(
          Object.fromEntries(
            loaded.map((item) => [item.id, item.graph])
          )
        )

        setStatus('ready')
      } catch (error) {
        if (!active) return

        setLoadError(
          error instanceof Error
            ? error.message
            : 'No se pudieron cargar los datos.'
        )

        setStatus('error')
      }
    }

    void load()

    return () => {
      active = false
    }
  }, [api])

  // Chat messages

  const sendPrompt = useCallback(
    async (courseId: string, content: string, files: File[] = [], conversationId?: string, lessonContext?: string) => {
      const now = new Date()
      const placeholderId = crypto.randomUUID()
      const userMessageId = crypto.randomUUID()

      setMessagesByCourse((current) => ({
        ...current,
        [courseId]: [
          ...(current[courseId] ?? []),
          {
            id: userMessageId,
            conversationId,
            role: 'user',
            createdAt: now,
            parts: [
              {
                type: 'markdown',
                content,
              },
            ],
          },
          {
            id: placeholderId,
            conversationId,
            role: 'assistant',
            createdAt: new Date(now.getTime() + 1000),
            awaitingResponse: files.length === 0,
            processingAttachments: files.length > 0,
            parts: [],
          },
        ],
      }))

 try {
  if (files.length > 0) {
    await uploadPromptFiles(courseId, files)

    void api.getCourseMaterials(courseId)
      .then(({ data }) => {
        setMaterialsByCourse((current) => ({
          ...current,
          [courseId]: data.map(adaptMaterial),
        }))
      })
      .catch(() => undefined)

      await prepareChatAttachments(courseId, files)

          setMessagesByCourse((current) => ({
            ...current,
            [courseId]: (current[courseId] ?? []).map((message) => (
              message.id === placeholderId
                ? {
                    ...message,
                    processingAttachments: false,
                    awaitingResponse: true,
                  }
                : message
            )),
          }))
        }

        const response = await requestPrompt(
          courseId,
          lessonContext ? `Contexto de la lección actual (úsalo para responder, sin repetirlo):\n${lessonContext}\n\nPregunta del estudiante: ${content}` : content,
          conversationId ?? conversationByCourse[courseId]
        )
        
        setConversationByCourse((current) => ({
          ...current,
          [courseId]: response.data.conversationId,
        }))
        setMessagesByCourse((current) => ({
          ...current,
          [courseId]: (current[courseId] ?? []).map((message) =>
            message.id === placeholderId || message.id === userMessageId
              ? { ...message, conversationId: response.data.conversationId }
              : message,
          ),
        }))
        setConversationsByCourse((current) => ({
          ...current,
          [courseId]: [
            {
              id: response.data.conversationId, courseId,
              title: content.trim().slice(0, 80),
              status: 'active',
              createdAt: now.toISOString(),
              updatedAt: new Date().toISOString()
            },
            ...(current[courseId] ?? []).filter((conversation) => conversation.id !== response.data.conversationId),
          ],
        }))
        void api.getCourseConversations(courseId).then((result) => {
          setConversationsByCourse((current) => ({ ...current, [courseId]: result.data }))
        }).catch(() => undefined)

        const assistant = await waitForAssistant(
          courseId,
          response.data.conversationId,
          response.data.jobId,
          response.data.messageId,
        )

        setMessagesByCourse((current) => ({
          ...current,
          [courseId]: [
            ...(current[courseId] ?? []).filter((message) => message.id !== placeholderId),
            { ...adaptAssistantMessage(assistant), conversationId: response.data.conversationId },
          ],
        }))
      } catch (error) {
        const errorMessage = error instanceof Error
          ? error.message
          : 'No se pudo obtener una respuesta del tutor.'

        setMessagesByCourse((current) => ({
          ...current,
          [courseId]: [
            ...(current[courseId] ?? []).filter((message) => message.id !== placeholderId),
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              createdAt: new Date(),
              isError: true,
              parts: [{ type: 'markdown', content: errorMessage }],
            },
          ],
        }))
      }
    },
    [api, conversationByCourse]
  )

  const createConversation = useCallback(async (courseId: string) => {
    const response = await api.startConversation(courseId)
    const conversation = response.data
    setConversationsByCourse((current) => ({
      ...current,
      [courseId]: [conversation, ...(current[courseId] ?? []).filter((item) => item.id !== conversation.id)],
    }))
    setConversationByCourse((current) => ({ ...current, [courseId]: conversation.id }))
    return conversation
  }, [api])

  // Materials management

  const refreshMaterials = useCallback(async (courseId: string) => {
    const response = await api.getCourseMaterials(courseId)
    const materials = response.data.map(adaptMaterial)
    setMaterialsByCourse((current) => ({
      ...current,
      [courseId]: materials,
    }))
    return materials
  }, [api])

  const refreshGraph = useCallback(async (courseId: string) => {
    const response = await api.getCourseGraph(courseId)
    setGraphsByCourse((current) => ({ ...current, [courseId]: response.data }))
  }, [api])

  const addMaterials = useCallback(
    async (courseId: string, files: File[]) => {
      const response = await api.createCourseMaterials(
        courseId,
        files,
      )

      const created = response.data.map(adaptMaterial)

      setMaterialsByCourse((current) => ({
        ...current,
        [courseId]: [
          ...created,
          ...(current[courseId] ?? []).filter((item) => !created.some((newItem) => newItem.id === item.id)),
        ],
      }))

      return created
    },
    [api]
  )

  const removeMaterial = useCallback(
    async (courseId: string, materialId: string) => {
      const result = await api.deleteCourseMaterial(
        courseId,
        materialId
      )

      if (result.data.deleted) {
        setMaterialsByCourse((current) => ({
          ...current,
          [courseId]: (current[courseId] ?? []).filter(
            (item) => item.id !== materialId
          ),
        }))
      }
    },
    [api]
  )

  // Course invitations
  const inviteCourseMember = useCallback((courseId: string, email: string) =>
    api.inviteCourseMember(courseId, email), [api])

  const getInvitations = useCallback(async () => (await api.getInvitations()).data, [api])

  const respondToInvitation = useCallback(async (invitationId: string, decision: InvitationDecision) =>
    (await api.respondToInvitation(invitationId, decision)).data, [api])

  const loadJoinedCourse = useCallback(async (courseId: string) => {
    const [course, materials, chat, graph] = await Promise.all([
      api.getCourse(courseId),
      api.getCourseMaterials(courseId),
      api.getCourseMessages(courseId),
      api.getCourseGraph(courseId),
    ])
    setMaterialsByCourse((current) => ({ ...current, [courseId]: materials.data.map(adaptMaterial) }))
    setMessagesByCourse((current) => ({ ...current, [courseId]: chat.data.map(adaptMessage) }))
    setGraphsByCourse((current) => ({ ...current, [courseId]: graph.data }))
    setCourses((current) => [course.data, ...current.filter((item) => item.id !== courseId)])
  }, [api])

  // Course creation
  const addCourse = useCallback(async (input: NewCourse, files: File[] = []) => {
    const creation = courseCleanup.current
    let createdCourse: Course | null = null
    try {
      // Resuelve compensaciones fallidas sin bloquear otras ingestas activas.
      for (const pendingId of [...creation.pendingCleanup]) {
        await cleanupCourse(pendingId)
      }

      const course = (await api.createCourse(input)).data
      createdCourse = course
      const materials = await prepareCourseMaterials(api, course.id, files)

      // Publica el curso solo cuando todos sus materiales están listos.
      setMaterialsByCourse((current) => ({ ...current, [course.id]: materials.map(adaptMaterial) }))
      setMessagesByCourse((current) => ({ ...current, [course.id]: [] }))
      setGraphsByCourse((current) => ({ ...current, [course.id]: { nodes: [], edges: [] } }))
      setCourses((current) => [course, ...current])
      return course
    } catch (error) {
      if (createdCourse) {
        creation.pendingCleanup.add(createdCourse.id)
        try {
          await cleanupCourse(createdCourse.id)
        } catch {
          const reason = error instanceof Error ? error.message : 'No se pudo preparar el curso.'
          throw new Error(
            `${reason} No se pudo retirar el curso ${createdCourse.id}. Vuelve a intentar para completar su eliminación.`,
          )
        }
      }
      throw error
    }
  }, [api, cleanupCourse])

  const updateCourse = useCallback(async (courseId: string, input: NewCourse) => {
    const current = courses.find((course) => course.id === courseId)
    if (!current) throw new Error('No se encontró el curso.')
    if (current.rowVersion == null) throw new Error('No se pudo verificar la versión del curso. Recarga la página e inténtalo de nuevo.')
    const response = await api.updateCourse(courseId, input, current.rowVersion)
    setCourses((items) => items.map((course) => course.id === courseId ? response.data : course))
    return response.data
  }, [api, courses])

  const getCourseMembers = useCallback(async (courseId: string) => {
    const { data } = await api.getCourseMembers(courseId)
    const myRole = data.find((member) => member.userId === profile?.id)?.role
    setCourses((items) => items.map((course) => course.id === courseId
      ? { ...course, members: data, myRole: myRole ?? course.myRole }
      : course))
    return data
  }, [api, profile?.id])

  const updateCourseMember = useCallback(
    (courseId: string, userId: string, update: CourseMemberUpdate) =>
      api.updateCourseMember(courseId, userId, update),
    [api],
  )

  const forgetCourse = useCallback((courseId: string) => {
    const withoutCourse = <T,>(items: Record<string, T>) => {
      const next = { ...items }
      delete next[courseId]
      return next
    }
    setCourses((items) => items.filter((course) => course.id !== courseId))
    setMaterialsByCourse(withoutCourse)
    setMessagesByCourse(withoutCourse)
    setGraphsByCourse(withoutCourse)
    setConversationByCourse(withoutCourse)
  }, [])

  const removeCourse = useCallback(async (courseId: string) => {
    await api.deleteCourse(courseId)
    forgetCourse(courseId)
  }, [api, forgetCourse])

  const leaveCourse = useCallback(async (courseId: string) => {
    await api.leaveCourse(courseId)
    forgetCourse(courseId)
  }, [api, forgetCourse])

  const updateProfile = useCallback(async (displayName: string) => {
    const response = await api.updateStudentProfile(displayName)
    setProfile(response.data)
  }, [api])

  // Context value

  const value = useMemo(
    () => ({
      status,
      profile,
      updateProfile,
      summary,
      courses,
      materialsByCourse,
      messagesByCourse,
      conversationsByCourse,
      graphsByCourse,
      loadError,
      sendPrompt,
      createConversation,
      addCourse,
      updateCourse,
      removeCourse,
      addMaterials,
      removeMaterial,
      refreshMaterials,
      inviteCourseMember,
      getInvitations,
      respondToInvitation,
      loadJoinedCourse,
      getCourseMembers,
      updateCourseMember,
      leaveCourse,
      refreshGraph,
    }),
    [
      status,
      profile,
      updateProfile,
      summary,
      courses,
      materialsByCourse,
      messagesByCourse,
      conversationsByCourse,
      graphsByCourse,
      loadError,
      sendPrompt,
      createConversation,
      addCourse,
      updateCourse,
      removeCourse,
      addMaterials,
      removeMaterial,
      refreshMaterials,
      inviteCourseMember,
      getInvitations,
      respondToInvitation,
      loadJoinedCourse,
      getCourseMembers,
      updateCourseMember,
      leaveCourse,
      refreshGraph,
    ]
  )

  // Provider render

  return (
    <AppDataContext.Provider value={value}>
      {children}
    </AppDataContext.Provider>
  )
}

// Custom hook

export function useAppData() {
  const value = useContext(AppDataContext)

  if (!value) {
    throw new Error(
      'useAppData debe usarse dentro de AppDataProvider'
    )
  }

  return value
}
