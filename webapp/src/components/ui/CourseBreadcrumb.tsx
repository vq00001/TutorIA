import { Link } from 'react-router-dom'

export function CourseBreadcrumb({ courseId, courseName, current, backTo }: { courseId: string; courseName: string; current?: string; backTo: string }) {
  return <nav className="course-breadcrumb" aria-label="Ruta de navegación"><Link to="/">Mis cursos</Link><span aria-hidden="true">/</span><Link to={`/cursos/${encodeURIComponent(courseId)}`}>{courseName}</Link>{current && <><span aria-hidden="true">/</span><span aria-current="page">{current}</span></>}</nav>
}
