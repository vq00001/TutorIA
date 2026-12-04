import type { Course, CourseMember } from '../../types'

export function canDeleteMaterial(course: Course, userId: string | undefined, uploadedById?: string) {
  if (!userId || course.status === 'archived') return false
  return course.myRole === 'coordinator' ||
    (course.myRole === 'student' && uploadedById === userId)
}

export function uploaderLabel(members: CourseMember[], currentUserId?: string, uploadedById?: string) {
  if (uploadedById && uploadedById === currentUserId) return 'ti'
  return members.find((member) => member.userId === uploadedById)?.displayName ?? 'un miembro no disponible'
}
