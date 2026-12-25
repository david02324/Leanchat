import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HOME_PROJECT, type Project } from '../src/lib/protocol.ts'

// Everything the server keeps lives in one directory as plain JSON.
export const DIR = process.env.LEANCHAT_HOME ?? join(homedir(), '.leanchat')
const CHATS = join(DIR, 'chats')
mkdirSync(CHATS, { recursive: true, mode: 0o700 })

function read<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function write(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, file)
}

const config = read(join(DIR, 'config.json'), { key: '' })
if (!config.key) {
  config.key = randomBytes(24).toString('base64url')
  write(join(DIR, 'config.json'), config)
}

/** The secret every API request must carry. Created on first run. */
export const key = config.key

const projects = read<Project[]>(join(DIR, 'projects.json'), [])

const home: Project = { id: HOME_PROJECT, path: homedir(), name: '~' }

export const listProjects = (): Project[] => [home, ...projects.filter((p) => p.path !== home.path)]

export function saveProjects(next: Project[]): void {
  projects.splice(0, projects.length, ...next.filter((p) => p.id !== HOME_PROJECT))
  write(join(DIR, 'projects.json'), projects)
}

/** The server only reads the two fields it merges by; the rest of a chat is the web app's business. */
export interface ChatMeta {
  id: string
  updatedAt: number
  deletedAt?: number
}

export interface StoredChat {
  meta: ChatMeta
  turns: unknown[]
}

const chatFile = (id: string) => join(CHATS, `${id}.json`)

const metas = new Map<string, ChatMeta>()
for (const name of readdirSync(CHATS)) {
  if (!name.endsWith('.json')) continue
  const chat = read<StoredChat | null>(join(CHATS, name), null)
  if (chat?.meta?.id) metas.set(chat.meta.id, chat.meta)
}

export const listChats = (): ChatMeta[] => [...metas.values()]

export const getChat = (id: string): StoredChat | null => (metas.has(id) ? read<StoredChat | null>(chatFile(id), null) : null)

/** Last write wins. Returns the stored metadata when the incoming copy is older and was not saved. */
export function putChat(chat: StoredChat): ChatMeta | null {
  const stored = metas.get(chat.meta.id)
  if (stored && stored.updatedAt > chat.meta.updatedAt) return stored
  write(chatFile(chat.meta.id), { meta: chat.meta, turns: chat.meta.deletedAt ? [] : chat.turns })
  metas.set(chat.meta.id, chat.meta)
  return null
}
