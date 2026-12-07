import { MemoryRouter } from 'react-router-dom'
import { AppShell } from '../../components/layout/AppShell'
import { AppDataProvider } from '../../contexts/AppDataContext'
import { ThemeProvider } from '../../contexts/ThemeContext'
import type { TutorIADataApi } from '../../services/databaseApi'
import type { Course, DashboardSummary, GraphologyExport, StudentProfile } from '../../types'
import { ProgressPreviewPage } from './ProgressPreviewPage'
const course: Course = { id: 'course-progress-preview', name: 'Cálculo I', description: 'Curso de muestra para revisar el mapa de dominio.', subject: 'Matemáticas', progress: 0, color: 'mauve', icon: '∫', nextTopic: 'Derivadas', lastActivity: 'Vista previa', myRole: 'student', status: 'active' }
const profile: StudentProfile = { id: 'preview-user', displayName: 'Basti Bernal', nickname: 'basti', email: 'preview@example.test', role: 'student' }
const summary: DashboardSummary = { studyHours: 0, studyHoursPeriod: 'last7DaysUtc', studyHoursByDay: [0, 0, 0, 0, 0, 0, 0], streakDays: 0, masteredConcepts: 0, masteredConceptsChange: 0, roadmapStep: 0, roadmapTotal: 0, nextSessionMinutes: 0, nextCourseId: course.id }
const graph: GraphologyExport = {
  nodes: [
    { key: 'functions', attributes: { label: 'Funciones y gráficas' } },
    { key: 'limits', attributes: { label: 'Límites' } },
    { key: 'continuity', attributes: { label: 'Continuidad' } },
    { key: 'derivatives', attributes: { label: 'Derivadas' } },
    { key: 'chain-rule', attributes: { label: 'Regla de la cadena' } },
    { key: 'applications', attributes: { label: 'Aplicaciones de la derivada' } },
  ],
  edges: [
    { key: 'functions-limits', source: 'functions', target: 'limits' },
    { key: 'limits-continuity', source: 'limits', target: 'continuity' },
    { key: 'functions-derivatives', source: 'functions', target: 'derivatives' },
    { key: 'derivatives-chain-rule', source: 'derivatives', target: 'chain-rule' },
    { key: 'derivatives-applications', source: 'derivatives', target: 'applications' },
  ],
}
const previewApi = {
  getStudentProfile: async () => ({ data: profile }),
  getDashboardSummary: async () => ({ data: summary }),
  getCourses: async () => ({ data: [course] }),
  getCourseMaterials: async () => ({ data: [] }),
  getCourseMessages: async () => ({ data: [] }),
  getCourseConversations: async () => ({ data: [] }),
  getCourseGraph: async () => ({ data: graph }),
} as unknown as TutorIADataApi
export function ProgressPreviewApp() {
  return <ThemeProvider><MemoryRouter initialEntries={['/cursos/course-progress-preview/progreso']}><AppDataProvider api={previewApi}><AppShell><ProgressPreviewPage /></AppShell></AppDataProvider></MemoryRouter></ThemeProvider>
}
