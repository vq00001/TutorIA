import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppDataProvider } from './contexts/AppDataContext'
import { ToastProvider } from './contexts/ToastContext'
import { AppShell } from './components/layout/AppShell'
import { LoginPage } from './pages/LoginPage'
import { getAccessToken, listenForAuthExpiration } from './services/authApi'
import './styles/exams.css'

const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })))
const CoursePage = lazy(() => import('./pages/CoursePage').then((m) => ({ default: m.CoursePage })))
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })))
const MaterialsPage = lazy(() => import('./pages/MaterialsPage').then((m) => ({ default: m.MaterialsPage })))
const CreateCoursePage = lazy(() => import('./pages/CreateCoursePage').then((m) => ({ default: m.CreateCoursePage })))
const RoadmapPage = lazy(() => import('./pages/RoadmapPage').then((m) => ({ default: m.RoadmapPage })))
const CourseProgressPage = lazy(() => import('./pages/CourseProgressPage').then((m) => ({ default: m.CourseProgressPage })))
const ExamPage = lazy(() => import('./pages/ExamPage').then((m) => ({ default: m.ExamPage })))
const TakeExamPage = lazy(() => import('./pages/TakeExamPage').then((m) => ({ default: m.TakeExamPage })))

const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

export default function App() {
  return <ToastProvider><AuthGate><AppDataProvider><AppShell><Suspense fallback={<div className="page-loading">Cargando módulo…</div>}><Routes>
    <Route path="/" element={<HomePage />} />
    <Route path="/configuracion" element={<SettingsPage />} />
    <Route path="/cursos/:courseId" element={<CoursePage />} />
    <Route path="/cursos/:courseId/chat" element={<ChatPage />} />
    <Route path="/cursos/crear" element={<CreateCoursePage />} />
    <Route path="/cursos/:courseId/grafo" element={<Navigate to="../roadmap" replace />} />
    <Route path="/cursos/:courseId/examenes" element={<ExamPage />} />
    <Route path="/cursos/:courseId/examen/:examId" element={<TakeExamPage />} />
    <Route path="/cursos/:courseId/roadmap/" element={<RoadmapPage />} />
    <Route path="/cursos/:courseId/progreso" element={<CourseProgressPage />} />
    <Route path="/cursos/:courseId/materiales" element={<MaterialsPage />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></Suspense></AppShell></AppDataProvider></AuthGate></ToastProvider>
}

function AuthGate({ children }: { children: ReactNode }) {
  const [authenticated, setAuthenticated] = useState(() => Boolean(getAccessToken()))

  useEffect(() => listenForAuthExpiration(() => setAuthenticated(false)), [])

  if (!authenticated) return <LoginPage onLogin={() => setAuthenticated(true)} />
  return children
}
