import * as db from './db'
import { api } from './server.svelte'
import type { ChatMeta, Turn } from './types'

// Chat sync through the LeanCode server: each chat is one document, merged by last write wins on `updatedAt`.

interface StoredChat {
  meta: ChatMeta
  turns: Turn[]
}

/** Uploads one chat (or its tombstone). A failure is left for the next full sync to repair. */
export async function pushChat(meta: ChatMeta, turns: Turn[]): Promise<void> {
  await api(`/chats/${meta.id}`, { method: 'PUT', body: { meta, turns } }).catch(() => {})
}

/**
 * Brings this browser and the server to the same set of chats. `skip` is a chat still being written.
 * Returns the ids of the chats that changed locally.
 */
export async function syncChats(skip: string | null): Promise<Set<string>> {
  const [local, remote] = await Promise.all([db.allMeta(), api<ChatMeta[]>('/chats')])
  const mine = new Map(local.map((m) => [m.id, m]))
  const theirs = new Map(remote.map((m) => [m.id, m]))
  const changed = new Set<string>()

  for (const r of remote) {
    const l = mine.get(r.id)
    if (r.id === skip || (l && l.updatedAt >= r.updatedAt)) continue
    if (r.deletedAt) {
      await db.putTombstones([r])
    } else {
      const chat = await api<StoredChat>(`/chats/${r.id}`)
      await db.saveChat(chat.meta, chat.turns)
    }
    changed.add(r.id)
  }
  for (const l of local) {
    const r = theirs.get(l.id)
    if (l.id === skip || (r && r.updatedAt >= l.updatedAt)) continue
    await pushChat(l, l.deletedAt ? [] : await db.getTurns(l.id))
  }
  return changed
}
