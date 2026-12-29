// Wire format between the web app and server/. Erasable TypeScript only: Node runs the server without a build.

/** Bumped on a breaking API change, so an old server is reported instead of half-working. */
export const API_VERSION = 1

export interface ServerInfo {
  version: number
  home: string
  standalone: boolean
}

/** A directory the agent works in. */
export interface Project {
  id: string
  path: string
  name: string
}

export interface SessionInfo {
  id: string
  title: string
  updatedAt: number
  running: boolean
}

export interface DirList {
  path: string
  parent: string | null
  dirs: { name: string; path: string }[]
}

/** 'auto' lets a classifier model approve or deny each action instead of asking. */
export type PermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan'

/** A model the agent can run on, as the server's Claude Code reports it. */
export interface CodeModel {
  id: string
  name: string
}

/** How the agent pays for its requests: the browser's API key, or the Claude Code login on the server machine. */
export type AuthMode = 'apiKey' | 'login'

/** The Claude Code login on the server machine: whether it works, what it offers, and its plan usage. */
export interface Account {
  login: { ok: boolean; plan?: string; email?: string }
  models: CodeModel[]
  usage: Usage | null
}

/** A picture attached to a message: its media type and its bytes in base64. */
export interface Image {
  type: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
  data: string
}

export const IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

/** A message needs text, images, or both. */
export interface SendBody {
  text: string
  images?: Image[]
  mode: PermissionMode
  /** A CodeModel id; '' leaves the choice to Claude Code's own setting. */
  model: string
  auth: AuthMode
  /** Required with `auth: 'apiKey'`. */
  apiKey?: string
}

export interface PermissionBody {
  allow: boolean
  always?: boolean
  /** Fills in an AskUserQuestion form: question text to the chosen answer, several choices joined with ", ". */
  answers?: Record<string, string>
}

/** The shape of an AskUserQuestion tool call's input. */
export interface Question {
  question: string
  header: string
  multiSelect?: boolean
  options: { label: string; description: string }[]
}

/** Plan limits of a claude.ai login. Not available with an API key. */
export interface Usage {
  plan: string | null
  windows: {
    kind: 'five_hour' | 'seven_day' | 'model'
    /** Model name, for a per-model window. */
    name?: string
    /** Percent used, 0 to 100. */
    used: number
    resetsAt: number | null
  }[]
}

/** One row of a Code session. The server flattens the agent's messages into these, live and from disk alike. */
export type Item =
  | { id: string; kind: 'user'; text: string; images?: Image[] }
  | { id: string; kind: 'text'; text: string; streaming?: boolean }
  | {
      id: string
      kind: 'tool'
      name: string
      input: unknown
      result?: string
      error?: boolean
      /** Set once the tool needed the user's permission. */
      ask?: 'pending' | 'allowed' | 'denied'
      reason?: string
    }
  | { id: string; kind: 'notice'; text: string; error?: boolean; /** 'auth': the credential was refused. */ code?: 'auth' }

/** A session stream opens with a snapshot, so a reconnecting client needs no replay. */
export type SessionEvent =
  | { t: 'snapshot'; items: Item[]; running: boolean }
  | { t: 'item'; item: Item }
  | { t: 'delta'; id: string; text: string }
  | { t: 'running'; running: boolean }

/**
 * A Chat mode conversation answered through the server's Claude Code login: text and images in, plain text out.
 * The model can search the web and read pages along the way; `tool` says which, while it does.
 */
export interface ChatBody {
  messages: { role: 'user' | 'assistant'; text: string; images?: Image[] }[]
  system?: string
  /** A CodeModel id, or empty for the account's default. */
  model?: string
}

export type ChatEvent =
  | { t: 'delta'; text: string }
  | { t: 'tool'; name: 'WebSearch' | 'WebFetch'; detail: string }
  | { t: 'done' }
  | { t: 'error'; text: string; code?: 'auth' }

/** The project every server has: sessions that belong to no project run in the home folder. */
export const HOME_PROJECT = 'home'

/** One string that carries a server's address and key, so connecting is a single paste. */
export function connectCode(url: string, key: string): string {
  return btoa(`${url} ${key}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function readConnectCode(code: string): { url: string; key: string } | null {
  try {
    const [url, key, ...rest] = atob(code.trim().replace(/-/g, '+').replace(/_/g, '/')).split(' ')
    return url && key && !rest.length ? { url, key } : null
  } catch {
    return null
  }
}
