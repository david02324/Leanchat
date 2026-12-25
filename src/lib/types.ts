import type Anthropic from '@anthropic-ai/sdk'

/** One message in a chat, wrapping the API's own message shape so it can be replayed unchanged. */
export interface Turn {
  id: string
  msg: Anthropic.MessageParam
  /** Model that produced an assistant turn. */
  model?: string
  stopReason?: Anthropic.StopReason | 'aborted' | null
  error?: string
  /** What a reply in progress is doing besides writing, such as a web search. Gone once it ends. */
  status?: string
}

/**
 * Chat metadata. Kept separate from the turns so the chat list loads without reading every message.
 * `updatedAt` and the `deletedAt` tombstone let sync merge two copies by last write wins.
 */
export interface ChatMeta {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  deletedAt?: number
}

export function textOf(content: Anthropic.MessageParam['content']): string {
  if (typeof content === 'string') return content
  let out = ''
  for (const block of content) if (block.type === 'text') out += block.text
  return out
}
