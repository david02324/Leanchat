import type Anthropic from '@anthropic-ai/sdk'
import type { Image } from './protocol'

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

export function imagesOf(content: Anthropic.MessageParam['content']): Image[] {
  if (typeof content === 'string') return []
  return content.flatMap((block) =>
    block.type === 'image' && block.source.type === 'base64' ? [{ type: block.source.media_type, data: block.source.data }] : [],
  )
}

/** Message content for the API: the images first, then the text. Plain text stays a string. */
export function contentOf(text: string, images: Image[] = []): Anthropic.MessageParam['content'] {
  if (!images.length) return text
  return [
    ...images.map((image) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: image.type, data: image.data } })),
    ...(text ? [{ type: 'text' as const, text }] : []),
  ]
}
