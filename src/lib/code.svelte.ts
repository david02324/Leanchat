import { t } from './i18n'
import type { Account, Image, Item, PermissionBody, Project, SendBody, SessionEvent, SessionInfo } from './protocol'
import { api, errorText, stream } from './server.svelte'
import { saveSettings, settings } from './settings.svelte'

// Code mode: agent sessions that run on the server, inside a project directory.

export const code = $state({
  projects: [] as Project[],
  sessions: [] as SessionInfo[],
  /** null means a session that starts with the next message. */
  sessionId: null as string | null,
  items: [] as Item[],
  running: false,
  /** Models and plan usage of the login the server's agent runs under. */
  account: null as Account | null,
  error: '',
})

const sessionPath = (id: string) => `/projects/${settings.projectId}/sessions/${id}`

let following: AbortController | null = null

/** `fresh` asks the server to look again instead of answering from its cache. */
export async function loadAccount(fresh = false): Promise<void> {
  try {
    code.account = await api<Account>(`/account${fresh ? '?fresh' : ''}`)
  } catch {
    // Usage and the model list are extras; the rest works without them.
  }
}

export async function loadProjects(): Promise<void> {
  void loadAccount()
  try {
    code.projects = await api<Project[]>('/projects')
    const known = code.projects.some((p) => p.id === settings.projectId)
    await selectProject(known ? settings.projectId : (code.projects[0]?.id ?? ''))
  } catch (e) {
    code.error = errorText(e)
  }
}

export async function selectProject(id: string): Promise<void> {
  settings.projectId = id
  saveSettings()
  newSession()
  code.sessions = []
  await loadSessions()
}

async function loadSessions(): Promise<void> {
  const id = settings.projectId
  if (!id) return
  try {
    const sessions = await api<SessionInfo[]>(`/projects/${id}/sessions`)
    if (id === settings.projectId) code.sessions = sessions
  } catch (e) {
    code.error = errorText(e)
  }
}

/** Returns an error message, or '' on success. */
export async function addProject(path: string): Promise<string> {
  try {
    const project = await api<Project>('/projects', { method: 'POST', body: { path } })
    if (!code.projects.some((p) => p.id === project.id)) code.projects.push(project)
    await selectProject(project.id)
    return ''
  } catch (e) {
    return errorText(e)
  }
}

export async function removeProject(id: string): Promise<void> {
  try {
    await api(`/projects/${id}`, { method: 'DELETE' })
    await loadProjects()
  } catch (e) {
    code.error = errorText(e)
  }
}

export function newSession(): void {
  following?.abort()
  following = null
  code.sessionId = null
  code.items = []
  code.running = false
  code.error = ''
}

export function openSession(id: string): void {
  if (id === code.sessionId) return
  newSession()
  code.sessionId = id
  void follow(id)
}

// Text deltas are buffered and flushed once per frame so a fast stream doesn't re-render per token.
const deltas = new Map<string, string>()
let frame = 0

function flush(): void {
  frame = 0
  for (const [id, text] of deltas) {
    const item = code.items.findLast((it) => it.id === id)
    if (item?.kind === 'text') item.text += text
  }
  deltas.clear()
}

function apply(event: SessionEvent): void {
  if (event.t === 'delta') {
    deltas.set(event.id, (deltas.get(event.id) ?? '') + event.text)
    frame ||= requestAnimationFrame(flush)
    return
  }
  // Land buffered text first, so events are applied in the order they arrived.
  if (frame) {
    cancelAnimationFrame(frame)
    flush()
  }
  if (event.t === 'snapshot') {
    code.items = event.items
    code.running = event.running
  } else if (event.t === 'item') {
    const i = code.items.findLastIndex((it) => it.id === event.item.id)
    if (i < 0) code.items.push(event.item)
    else code.items[i] = event.item
  } else {
    code.running = event.running
    if (!event.running) {
      void loadSessions()
      void loadAccount()
    }
  }
}

/** Keeps the session's stream open, reconnecting after a drop. Every connection starts with a fresh snapshot. */
async function follow(id: string): Promise<void> {
  const control = (following = new AbortController())
  let delay = 500
  while (!control.signal.aborted) {
    try {
      await stream<SessionEvent>(
        `${sessionPath(id)}/stream`,
        (event) => {
          delay = 500
          code.error = ''
          apply(event)
        },
        control.signal,
      )
    } catch (e) {
      if (control.signal.aborted) return
      code.error = errorText(e)
    }
    await new Promise((resolve) => setTimeout(resolve, delay))
    delay = Math.min(delay * 2, 10_000)
  }
}

export async function sendCode(text: string, images: Image[] = []): Promise<void> {
  text = text.trim()
  if ((!text && !images.length) || !settings.projectId || code.running) return
  const body: SendBody = {
    text,
    ...(images.length ? { images } : {}),
    mode: settings.permissionMode,
    model: settings.codeModel,
    ...(settings.auth === 'login' ? { auth: 'login' } : { auth: 'apiKey', apiKey: settings.apiKey }),
  }
  code.error = ''
  try {
    if (code.sessionId) {
      await api(`${sessionPath(code.sessionId)}/messages`, { method: 'POST', body })
    } else {
      const { id } = await api<{ id: string }>(`/projects/${settings.projectId}/sessions`, { method: 'POST', body })
      code.sessions.unshift({ id, title: text.replace(/\s+/g, ' ').slice(0, 60) || t.image, updatedAt: Date.now(), running: true })
      openSession(id)
    }
  } catch (e) {
    code.error = errorText(e)
  }
}

async function post(path: string, body?: unknown): Promise<void> {
  if (!code.sessionId) return
  try {
    await api(`${sessionPath(code.sessionId)}${path}`, { method: 'POST', body: body ?? {} })
  } catch (e) {
    code.error = errorText(e)
  }
}

export const answer = (toolId: string, reply: PermissionBody) => post(`/permissions/${toolId}`, reply)

export const interrupt = () => post('/interrupt')
