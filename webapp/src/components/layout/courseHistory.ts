import type { ChatMessage } from '../../types'

const MAX_CHAT_HISTORY_ITEMS = 8

interface HistoryItem {
  id: string
  title: string
}

export function getRecentConversations(messages: ChatMessage[]): HistoryItem[] {
  const ids = new Set<string>()
  const titles = new Map<string, string>()

  for (const message of messages) {
    const id = message.conversationId
    if (!id) continue

    ids.add(id)
    if (message.role === 'user' && !titles.has(id)) {
      const content = message.parts.find((part) => part.type === 'markdown')?.content
      titles.set(id, content?.slice(0, 28) ?? '')
    }
  }

  return [...ids]
    .slice(-MAX_CHAT_HISTORY_ITEMS)
    .reverse()
    .map((id, index) => ({
      id,
      title: titles.get(id) || `Conversación ${index + 1}`,
    }))
}

