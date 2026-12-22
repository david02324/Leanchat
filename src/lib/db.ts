import type { ChatMeta, Turn } from './types'

// The only module that touches IndexedDB. Sync with a server (sync.ts) reads and writes through it.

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

/** Every chat's metadata, tombstones included. */
export async function allMeta(): Promise<ChatMeta[]> {
  const db = await open()
  return result<ChatMeta[]>(db.transaction('meta').objectStore('meta').getAll())
}

export async function listChats(): Promise<ChatMeta[]> {
  return (await allMeta()).filter((c) => !c.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt)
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

/** Drops the messages but keeps a tombstone, so the deletion can reach other devices. Returns the tombstones. */
export async function deleteChats(ids: string[]): Promise<ChatMeta[]> {
  const now = Date.now()
  const tombstones = ids.map((id): ChatMeta => ({ id, title: '', createdAt: now, updatedAt: now, deletedAt: now }))
  await putTombstones(tombstones)
  return tombstones
}

export async function putTombstones(tombstones: ChatMeta[]): Promise<void> {
  const db = await open()
  const tx = db.transaction(['meta', 'turns'], 'readwrite')
  for (const meta of tombstones) {
    tx.objectStore('meta').put(meta)
    tx.objectStore('turns').delete(meta.id)
  }
  await done(tx)
}
