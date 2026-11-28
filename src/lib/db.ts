import type { ChatMeta, Turn } from './types'

// The only module that touches persistence. A sync backend plugs in here later.

let dbp: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('leanchat', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meta', { keyPath: 'id' })
      req.result.createObjectStore('turns')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}

export async function listChats(): Promise<ChatMeta[]> {
  const db = await open()
  const all = await result<ChatMeta[]>(db.transaction('meta').objectStore('meta').getAll())
  return all.filter((c) => !c.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getTurns(id: string): Promise<Turn[]> {
  const db = await open()
  return (await result<Turn[] | undefined>(db.transaction('turns').objectStore('turns').get(id))) ?? []
}

export async function saveChat(meta: ChatMeta, turns: Turn[]): Promise<void> {
  const db = await open()
  const tx = db.transaction(['meta', 'turns'], 'readwrite')
  tx.objectStore('meta').put(meta)
  tx.objectStore('turns').put(turns, meta.id)
  await done(tx)
}

/** Drops the messages but keeps a tombstone, so a deletion can propagate once sync exists. */
export async function deleteChats(ids: string[]): Promise<void> {
  const db = await open()
  const tx = db.transaction(['meta', 'turns'], 'readwrite')
  const now = Date.now()
  for (const id of ids) {
    tx.objectStore('meta').put({ id, title: '', createdAt: now, updatedAt: now, deletedAt: now } satisfies ChatMeta)
    tx.objectStore('turns').delete(id)
  }
  await done(tx)
}
