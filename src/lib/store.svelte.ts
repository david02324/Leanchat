import * as db from './db'
import { describeError, isAuthError, listModels, preload, streamReply, type ModelInfo } from './claude'
import { loadProjects } from './code.svelte'
import { t } from './i18n'
import { watchKeyboard } from './keyboard'
import { loadMarkdown } from './markdown.svelte'
import { readConnectCode, type ChatBody, type ChatEvent, type Image } from './protocol'
import { connect, server, stream } from './server.svelte'
import { read, saveSettings, settings, write } from './settings.svelte'
import { pushChat, syncChats } from './sync'
import { contentOf, imagesOf, textOf, type ChatMeta, type Turn } from './types'
import { watchUpdates } from './update'

const LS_MODELS = 'leanchat:models'
const DAY = 86_400_000

export { saveSettings, settings }

const cachedModels = read(LS_MODELS, { at: 0, list: [] as ModelInfo[] })

export const app = $state({
  chats: [] as ChatMeta[],
  /** null means an unsaved draft chat. */
  currentId: null as string | null,
  turns: [] as Turn[],
  /** Chat that is receiving a reply right now, if any. */
  streamingId: null as string | null,
  models: cachedModels.list,
  sidebar: false,
  settings: false,
})

// The streaming chat keeps its own turns array so the reply keeps landing if the user opens another chat.
let live: { id: string; turns: Turn[] } | null = null
let abort: AbortController | null = null

const uid = () => crypto.randomUUID()

/** How Chat mode reaches Claude right now: the API key in this browser, or the Claude Code login on the server. */
export const chatVia = (): 'key' | 'login' | null =>
  settings.auth === 'login' ? (server.info ? 'login' : null) : settings.apiKey ? 'key' : null

/** A reply through the server carries text only, and fails by throwing what the server said. */
async function streamLoginReply(
  body: ChatBody,
  onText: (delta: string) => void,
  onStatus: (status: string) => void,
  signal: AbortSignal,
): Promise<void> {
  let ended = false
  await stream<ChatEvent>(
    '/chat',
    (event) => {
      if (event.t === 'delta') return onText(event.text)
      if (event.t === 'tool') return onStatus(`${event.name === 'WebSearch' ? t.searching : t.reading} ${event.detail}`)
      ended = true
      if (event.t === 'error') throw new Error(event.code === 'auth' ? `${t.loginOff} ${t.loginGuide}` : event.text)
    },
    signal,
    { method: 'POST', body },
  )
  if (!ended) throw new Error(t.errServer)
}

export async function init(): Promise<void> {
  app.chats = await db.listChats()
  if (settings.apiKey && Date.now() - cachedModels.at > DAY) void refreshModels()
  // Warm the lazy chunks once the shell is on screen, so the first message doesn't wait on them.
  const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 200))
  idle(() => {
    void loadMarkdown()
    if (settings.apiKey) preload()
  })

  // A link from the server's own startup message carries its connect code in the fragment.
  const code = new URLSearchParams(location.hash.slice(1)).get('connect')
  if (code) {
    history.replaceState(null, '', location.pathname + location.search)
    void connectServer(code)
  } else {
    void reconnect()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void (server.info ? syncNow() : reconnect())
  })

  // A reload would drop a reply that is streaming into this tab, or a message being typed.
  watchKeyboard()
  watchUpdates(() => app.streamingId !== null || [...document.querySelectorAll('textarea')].some((el) => el.value !== ''))
}

/** Returns an error message, or '' on success. */
export async function connectServer(code: string): Promise<string> {
  const target = readConnectCode(code)
  if (!target) return t.errServerCode
  return connectTo(target.url, target.key)
}

async function connectTo(address: string, key: string): Promise<string> {
  const error = await connect(address, key)
  if (!error) {
    // Someone who connects a server without ever entering an API key is here for the Claude Code login.
    if (!settings.apiKey && settings.auth === 'apiKey') {
      settings.auth = 'login'
      saveSettings()
    }
    void syncNow()
    void loadProjects()
  }
  return error
}

async function reconnect(): Promise<void> {
  if (settings.serverUrl) await connectTo(settings.serverUrl, settings.serverKey)
}

/** Merges chats with the server, then reloads whatever on screen changed underneath. */
export async function syncNow(): Promise<void> {
  if (!server.info) return
  try {
    const changed = await syncChats(app.streamingId)
    if (!changed.size) return
    app.chats = await db.listChats()
    const id = app.currentId
    if (!id || !changed.has(id)) return
    if (app.chats.some((c) => c.id === id)) app.turns = await db.getTurns(id)
    else newChat()
  } catch {
    // Offline or the server is down; the next sync catches up.
  }
}

export async function refreshModels(): Promise<void> {
  if (!settings.apiKey) return
  try {
    app.models = await listModels(settings.apiKey)
    write(LS_MODELS, { at: Date.now(), list: app.models })
  } catch {
    // Keep the cached list; a bad key surfaces on the next message.
  }
}

/** Validates the key against the API before saving it. Returns an error message, or '' on success. */
export async function setApiKey(key: string): Promise<string> {
  key = key.trim()
  if (key) {
    try {
      const models = await listModels(key)
      app.models = models
      write(LS_MODELS, { at: Date.now(), list: models })
    } catch (e) {
      // Only a rejected key blocks saving; a network blip should not.
      if (await isAuthError(e)) return describeError(e)
    }
  }
  settings.apiKey = key
  saveSettings()
  return ''
}

export function newChat(): void {
  app.currentId = null
  app.turns = []
  app.sidebar = false
}

export async function openChat(id: string): Promise<void> {
  app.sidebar = false
  if (id === app.currentId) return
  app.turns = live?.id === id ? live.turns : await db.getTurns(id)
  app.currentId = id
}

export async function removeChat(id: string): Promise<void> {
  const meta = app.chats.find((c) => c.id === id)
  if (meta) meta.deletedAt = Date.now()
  if (app.streamingId === id) stop()
  app.chats = app.chats.filter((c) => c.id !== id)
  if (app.currentId === id) newChat()
  pushDeleted(await db.deleteChats([id]))
}

function pushDeleted(tombstones: ChatMeta[]): void {
  if (server.info) for (const meta of tombstones) void pushChat(meta, [])
}

export async function removeAllChats(): Promise<void> {
  const ids = app.chats.map((c) => c.id)
  for (const c of app.chats) c.deletedAt = Date.now()
  stop()
  app.chats = []
  newChat()
  pushDeleted(await db.deleteChats(ids))
}

export function stop(): void {
  abort?.abort()
}

export async function send(text: string, images: Image[] = []): Promise<void> {
  text = text.trim()
  if ((!text && !images.length) || app.streamingId || !chatVia()) return
  if (!app.currentId) {
    const now = Date.now()
    const id = uid()
    app.chats.unshift({ id, title: text.replace(/\s+/g, ' ').slice(0, 60) || t.image, createdAt: now, updatedAt: now })
    app.currentId = id
  }
  app.turns.push({ id: uid(), msg: { role: 'user', content: contentOf(text, images) } })
  await reply(app.currentId)
}

/** Drops the last reply and asks again. Also the way out of a failed or stopped reply. */
export async function regenerate(): Promise<void> {
  if (app.streamingId || !app.currentId || !chatVia()) return
  while (app.turns.at(-1)?.msg.role === 'assistant') app.turns.pop()
  if (app.turns.length) await reply(app.currentId)
}

function persist(meta: ChatMeta, turns: Turn[]): Promise<void> {
  if (meta.deletedAt) return Promise.resolve()
  return db.saveChat($state.snapshot(meta), $state.snapshot(turns) as Turn[])
}

// An assistant turn that produced nothing (error, refusal, instant stop) can't be sent back to the API.
const sendable = (turn: Turn) => turn.msg.role === 'user' || turn.msg.content.length > 0

async function reply(chatId: string): Promise<void> {
  const turns = app.turns
  const meta = app.chats.find((c) => c.id === chatId)
  if (!meta) return

  const messages = turns.filter(sendable).map((turn) => $state.snapshot(turn.msg))
  const via = chatVia()
  const model = via === 'login' ? settings.codeModel : settings.model
  turns.push({ id: uid(), msg: { role: 'assistant', content: '' }, model })
  const turn = turns[turns.length - 1]!

  meta.updatedAt = Date.now()
  app.chats = [meta, ...app.chats.filter((c) => c !== meta)]
  live = { id: chatId, turns }
  app.streamingId = chatId
  const controller = (abort = new AbortController())
  void persist(meta, turns)

  // Text deltas are buffered and flushed once per frame so a fast stream doesn't re-render per token.
  let text = ''
  let frame = 0
  const flush = () => {
    frame = 0
    turn.msg.content = text
  }

  const onText = (delta: string) => {
    turn.status = undefined
    text += delta
    frame ||= requestAnimationFrame(flush)
  }

  try {
    if (via === 'login') {
      const body: ChatBody = {
        messages: messages.map((m) => {
          const images = imagesOf(m.content)
          return { role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const), text: textOf(m.content), ...(images.length ? { images } : {}) }
        }),
        system: settings.system.trim(),
        model,
      }
      await streamLoginReply(body, onText, (status) => (turn.status = status), controller.signal)
      cancelAnimationFrame(frame)
      turn.msg.content = text
      turn.stopReason = 'end_turn'
      return
    }
    const message = await streamReply({
      apiKey: settings.apiKey,
      model,
      maxTokens: Math.min(64_000, app.models.find((m) => m.id === model)?.maxTokens ?? 64_000),
      system: settings.system.trim(),
      messages,
      signal: controller.signal,
      onText,
    })
    cancelAnimationFrame(frame)
    // Keep the full content blocks (not just the text) so later turns replay them unchanged.
    turn.msg.content = message.content
    turn.stopReason = message.stop_reason
  } catch (e) {
    cancelAnimationFrame(frame)
    turn.msg.content = text
    if (controller.signal.aborted) turn.stopReason = 'aborted'
    else turn.error = via === 'login' ? (e instanceof Error ? e.message : String(e)) : await describeError(e)
  } finally {
    delete turn.status
    app.streamingId = null
    live = null
    abort = null
    meta.updatedAt = Date.now()
    await persist(meta, turns)
    if (server.info && !meta.deletedAt) void pushChat($state.snapshot(meta), $state.snapshot(turns) as Turn[])
  }
}
