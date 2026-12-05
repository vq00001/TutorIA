import { BookOpenCheck } from "lucide-react"
import { File, FileText, FileArchive, Image } from "lucide-react"
export const ExamIcon = BookOpenCheck;

export function chooseIcon(filename: string) {
  const extension = filename.split('.').pop()?.toLowerCase()

  switch (extension) {
    case 'pdf':
    case 'txt':
    case 'md':
      return FileText

    case 'zip':
      return FileArchive

    case 'png':
    case 'jpg':
    case 'jpeg':
      return Image

    default:
      return File
  }
}

