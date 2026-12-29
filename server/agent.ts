import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  getSessionMessages,
  listSessions,
  query,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type { Account, ChatBody, ChatEvent, CodeModel, Image, Item, PermissionMode, Project, SendBody, SessionEvent, SessionInfo, Usage } from '../src/lib/protocol.ts'
import * as store from './store.ts'

type TextItem = Extract<Item, { kind: 'text' }>
type ToolItem = Extract<Item, { kind: 'tool' }>
type Listener = (event: SessionEvent) => void
type Decide = (allow: boolean, always?: boolean, answers?: Record<string, string>) => void

/** How long an agent process stays up after a turn, so a follow-up skips the restart. */
const IDLE_MS = 10 * 60_000
const MAX_RESULT = 20_000

/** A session with a live agent process. It belongs to the server, not to any browser tab. */
interface Run {
  project: Project
  items: Item[]
  tools: Map<string, ToolItem>
  running: boolean
  interrupted: boolean
  mode: PermissionMode
  model: string
  /** The credential the process was started with: 'login', or the API key. Fixed for the process's life. */
  cred: string
  authFailed: boolean
  /** Settles when the agent process is gone. */
  done: Promise<void>
  q: Query
  say(text: string, images: Image[]): void
  end(): void
  /** Permission prompts waiting for an answer, by tool-use id. */
  pending: Map<string, Decide>
  /** Text items still streaming, oldest first. */
  streaming: TextItem[]
  idle?: NodeJS.Timeout
}

/**
 * The environment for an agent process. An inherited key would silently take precedence over the login,
 * so it is always dropped; API key mode puts the browser's key back.
 */
function envFor(cred: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  if (cred !== 'login') env.ANTHROPIC_API_KEY = cred
  return env
}

/**
 * Where the SDK has no Claude Code build for the platform (Termux on Android, say), this names one to run
 * instead. Without it the SDK uses the build that npm installed alongside it.
 */
const executable = process.env.LEANCODE_CLAUDE ? { pathToClaudeCodeExecutable: process.env.LEANCODE_CLAUDE } : {}

const credOf = (body: SendBody) => (body.auth === 'login' ? 'login' : (body.apiKey ?? ''))

/** Set when the login was refused mid-session; an expired login still reads as signed in until it is used. */
let loginBroken = false

const runs = new Map<string, Run>()
const starting = new Map<string, Promise<Run>>()
const listeners = new Map<string, Set<Listener>>()

function emit(sid: string, event: SessionEvent): void {
  for (const fn of listeners.get(sid) ?? []) fn(event)
}

interface Block {
  type: string
  text?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
  source?: { type?: string; media_type?: string; data?: string }
}

type Part = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: Image['type']; data: string } }

const imagePart = (image: Image): Part => ({ type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } })

function blocksOf(message: unknown): Block[] {
  const content = (message as { content?: unknown } | null)?.content
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return Array.isArray(content) ? (content as Block[]) : []
}

function resultText(content: unknown): string {
  const text = blocksOf({ content })
    .map((b) => (b.type === 'text' ? (b.text ?? '') : `[${b.type}]`))
    .join('\n')
  return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n…` : text
}

function applyResult(tools: Map<string, ToolItem>, block: Block): ToolItem | undefined {
  const tool = tools.get(block.tool_use_id ?? '')
  if (!tool) return
  tool.result = resultText(block.content)
  if (block.is_error) tool.error = true
  return tool
}

// Transcripts carry text the harness wrote on the user's behalf; it is not something the user said.
const HARNESS = /^\s*<(system-reminder|local-command-|command-|task-notification)/

async function history(sid: string, dir: string): Promise<{ items: Item[]; tools: Map<string, ToolItem> }> {
  const items: Item[] = []
  const tools = new Map<string, ToolItem>()
  const messages = await getSessionMessages(sid, { dir }).catch(() => [])
  for (const m of messages) {
    if (m.parent_tool_use_id || m.type === 'system') continue
    // Images the user attached come before the text they belong to.
    let images: Image[] = []
    const userItem = (id: string, text: string) => {
      items.push({ id, kind: 'user', text, ...(images.length ? { images } : {}) })
      images = []
    }
    blocksOf(m.message).forEach((b, i) => {
      const id = `${m.uuid}:${i}`
      if (b.type === 'text' && b.text?.trim()) {
        if (m.type === 'assistant') items.push({ id, kind: 'text', text: b.text })
        else if (!HARNESS.test(b.text)) userItem(id, b.text)
      } else if (b.type === 'image' && m.type === 'user' && b.source?.type === 'base64' && b.source.data) {
        images.push({ type: b.source.media_type as Image['type'], data: b.source.data })
      } else if (b.type === 'tool_use' && b.id) {
        const tool: ToolItem = { id: b.id, kind: 'tool', name: b.name ?? '', input: b.input }
        tools.set(tool.id, tool)
        items.push(tool)
      } else if (b.type === 'tool_result') {
        applyResult(tools, b)
      }
    })
    if (images.length) userItem(`${m.uuid}:images`, '')
  }
  return { items, tools }
}

async function start(sid: string, project: Project, fresh: boolean, body: SendBody): Promise<Run> {
  const { mode, model } = body
  const cred = credOf(body)
  const { items, tools } = fresh ? { items: [], tools: new Map<string, ToolItem>() } : await history(sid, project.path)

  const queue: SDKUserMessage[] = []
  let wake = () => {}
  let ended = false
  // Streaming input keeps one process across turns and is what makes interrupt and permission prompts work.
  async function* input(): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      while (queue.length) yield queue.shift()!
      if (ended) return
      await new Promise<void>((resolve) => (wake = resolve))
    }
  }

  const put = <T extends Item>(item: T): T => {
    run.items.push(item)
    emit(sid, { t: 'item', item })
    return item
  }
  const touch = (item: Item) => emit(sid, { t: 'item', item })
  const toolItem = (id: string, name: string, toolInput: unknown): ToolItem => {
    let tool = run.tools.get(id)
    if (!tool) {
      tool = put({ id, kind: 'tool', name, input: toolInput })
      run.tools.set(id, tool)
    }
    return tool
  }
  const setRunning = (running: boolean) => {
    if (run.running === running) return
    run.running = running
    emit(sid, { t: 'running', running })
  }
  const settle = () => {
    for (const item of run.streaming.splice(0)) {
      delete item.streaming
      touch(item)
    }
    for (const decide of [...run.pending.values()]) decide(false)
  }

  const run: Run = {
    project,
    items,
    tools,
    running: false,
    interrupted: false,
    mode,
    model,
    cred,
    authFailed: false,
    done: Promise.resolve(),
    pending: new Map(),
    streaming: [],
    say(text, images) {
      clearTimeout(run.idle)
      run.interrupted = false
      run.authFailed = false
      put({ id: randomUUID(), kind: 'user', text, ...(images.length ? { images } : {}) })
      setRunning(true)
      const content = images.length ? [...images.map(imagePart), ...(text ? [{ type: 'text' as const, text }] : [])] : text
      queue.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: sid })
      wake()
    },
    end() {
      ended = true
      wake()
    },
    q: query({
      prompt: input(),
      options: {
        cwd: project.path,
        env: envFor(cred),
        ...executable,
        ...(fresh ? { sessionId: sid } : { resume: sid }),
        permissionMode: mode,
        ...(model ? { model } : {}),
        includePartialMessages: true,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        canUseTool: (name, toolInput, { signal, suggestions, decisionReason, toolUseID }) =>
          new Promise<PermissionResult>((resolve) => {
            const tool = toolItem(toolUseID, name, toolInput)
            tool.ask = 'pending'
            if (decisionReason) tool.reason = decisionReason
            touch(tool)
            const decide: Decide = (allow, always, answers) => {
              if (!run.pending.delete(tool.id)) return
              tool.ask = allow ? 'allowed' : 'denied'
              // AskUserQuestion is answered through its permission prompt: the answers ride back in its input.
              if (allow && answers) tool.input = { ...toolInput, answers }
              touch(tool)
              resolve(
                allow
                  ? {
                      behavior: 'allow',
                      ...(answers ? { updatedInput: { ...toolInput, answers } } : {}),
                      ...(always && suggestions ? { updatedPermissions: suggestions } : {}),
                    }
                  : { behavior: 'deny', message: 'The user denied this tool call.' },
              )
            }
            run.pending.set(tool.id, decide)
            signal.addEventListener('abort', () => decide(false))
          }),
      },
    }),
  }

  const handle = (m: SDKMessage) => {
    if (m.type === 'result') {
      settle()
      if (m.subtype !== 'success') {
        if (!run.interrupted) put({ id: randomUUID(), kind: 'notice', error: true, text: m.errors.join('\n') || m.subtype })
      } else if (m.is_error && !run.authFailed) {
        put({ id: randomUUID(), kind: 'notice', error: true, text: m.result })
      }
      setRunning(false)
      run.idle = setTimeout(run.end, IDLE_MS)
      return
    }
    // Subagent traffic stays folded inside the tool call that started it.
    if (m.type !== 'stream_event' && m.type !== 'assistant' && m.type !== 'user') return
    if (m.parent_tool_use_id) return

    if (m.type === 'stream_event') {
      const e = m.event
      if (e.type === 'content_block_start' && e.content_block.type === 'text') {
        run.streaming.push(put({ id: randomUUID(), kind: 'text', text: '', streaming: true }))
      } else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
        const item = run.streaming.at(-1)
        if (!item) return
        item.text += e.delta.text
        emit(sid, { t: 'delta', id: item.id, text: e.delta.text })
      }
    } else if (m.type === 'assistant') {
      if (m.error === 'authentication_failed') {
        // The web app words this itself: what to do about it depends on the sign-in mode.
        run.authFailed = true
        put({ id: randomUUID(), kind: 'notice', error: true, code: 'auth', text: resultText(blocksOf(m.message)) })
        if (cred === 'login') markLogin(true)
        return
      }
      if (cred === 'login' && loginBroken) markLogin(false)
      for (const b of blocksOf(m.message)) {
        if (b.type === 'text') {
          // The finished block replaces whatever its stream delivered.
          const item = run.streaming.shift()
          if (item) {
            item.text = b.text ?? ''
            delete item.streaming
            touch(item)
          } else if (b.text?.trim()) {
            put({ id: randomUUID(), kind: 'text', text: b.text })
          }
        } else if (b.type === 'tool_use' && b.id) {
          toolItem(b.id, b.name ?? '', b.input)
        }
      }
    } else {
      for (const b of blocksOf(m.message)) {
        const tool = b.type === 'tool_result' ? applyResult(run.tools, b) : undefined
        if (tool) touch(tool)
      }
    }
  }

  run.done = (async () => {
    try {
      for await (const m of run.q) handle(m)
    } catch (e) {
      if (!run.interrupted) put({ id: randomUUID(), kind: 'notice', error: true, text: e instanceof Error ? e.message : String(e) })
    } finally {
      clearTimeout(run.idle)
      if (runs.get(sid) === run) runs.delete(sid)
      settle()
      setRunning(false)
    }
  })()

  runs.set(sid, run)
  return run
}

/** Sends a message, starting a session (`sid` null) or its agent process as needed. Returns the session id. */
export async function send(project: Project, sid: string | null, body: SendBody): Promise<string> {
  const id = sid ?? randomUUID()
  let run = runs.get(id)
  if (run && run.cred !== credOf(body)) {
    // The credential is part of the process's environment, so switching it means a new process.
    if (run.running) throw new Error('The session is busy.')
    run.interrupted = true
    run.q.close()
    await run.done
    run = undefined
  }
  if (!run) {
    let pending = starting.get(id)
    if (!pending) {
      pending = start(id, project, sid === null, body).finally(() => starting.delete(id))
      starting.set(id, pending)
    }
    run = await pending
  }
  if (run.mode !== body.mode) {
    await run.q.setPermissionMode(body.mode)
    run.mode = body.mode
  }
  if (run.model !== body.model) {
    await run.q.setModel(body.model || undefined)
    run.model = body.model
  }
  run.say(body.text, body.images ?? [])
  return id
}

export function answer(sid: string, toolId: string, allow: boolean, always: boolean, answers?: Record<string, string>): boolean {
  const decide = runs.get(sid)?.pending.get(toolId)
  decide?.(allow, always, answers)
  return decide !== undefined
}

const USAGE_TTL = 60_000
// The families offered in the model picker; each shows its newest model.
const FAMILIES = ['Fable', 'Opus', 'Sonnet']

let models: CodeModel[] | undefined
let accountAt = 0
let accountRead: Promise<Account> | undefined

async function readUsage(q: Query): Promise<Usage | null> {
  try {
    // The SDK marks this call experimental; if it goes away, usage is simply not shown.
    const data = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
    const limits = data.rate_limits
    if (!data.rate_limits_available || !limits) return null
    const windows: Usage['windows'] = []
    const add = (kind: Usage['windows'][number]['kind'], w?: { utilization: number | null; resets_at: string | null } | null, name?: string) => {
      if (w?.utilization == null) return
      windows.push({ kind, ...(name ? { name } : {}), used: w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : null })
    }
    add('five_hour', limits.five_hour)
    add('seven_day', limits.seven_day)
    for (const m of limits.model_scoped ?? []) add('model', m, m.display_name)
    return { plan: data.subscription_type, windows }
  } catch {
    return null
  }
}

function markLogin(broken: boolean): void {
  loginBroken = broken
  accountAt = 0
}

async function readAccount(): Promise<Account> {
  // The answers come from an agent process running on the login. Borrow a live one, or start one that is never given a prompt.
  const live = [...runs.values()].find((run) => run.cred === 'login')?.q
  const q =
    live ??
    query({
      prompt: (async function* (): AsyncGenerator<SDKUserMessage> {
        await new Promise(() => {})
      })(),
      options: { persistSession: false, settingSources: [], env: envFor('login'), ...executable },
    })
  try {
    const info = await q.accountInfo()
    // A long-lived token (CLAUDE_CODE_OAUTH_TOKEN) signs in without the profile, so it shows only as a token source.
    const signedIn = Boolean(info.subscriptionType || info.email || (info.tokenSource && info.tokenSource !== 'none'))
    if (!models) {
      // Claude Code lists a family's newest model first.
      const all = await q.supportedModels()
      models = FAMILIES.flatMap((family) => {
        const found = all.find((m) => m.displayName.startsWith(family))
        return found ? [{ id: found.value, name: found.displayName }] : []
      })
    }
    return {
      login: {
        ok: signedIn && !loginBroken,
        ...(info.subscriptionType ? { plan: info.subscriptionType } : {}),
        ...(info.email ? { email: info.email } : {}),
      },
      models,
      usage: signedIn ? await readUsage(q) : null,
    }
  } catch {
    return { login: { ok: false }, models: models ?? [], usage: null }
  } finally {
    if (!live) q.close()
  }
}

/** Cached briefly, since without a live session it costs a process start. `fresh` skips the cache. */
export function account(fresh = false): Promise<Account> {
  if (fresh || !accountRead || Date.now() - accountAt > USAGE_TTL) {
    accountAt = Date.now()
    accountRead = readAccount()
  }
  return accountRead
}

export async function interrupt(sid: string): Promise<void> {
  const run = runs.get(sid)
  if (!run?.running) return
  run.interrupted = true
  await run.q.interrupt()
}

/** Delivers a snapshot, then every later event, until the returned function is called. */
export async function subscribe(sid: string, project: Project, fn: Listener): Promise<() => void> {
  const disk = runs.has(sid) ? [] : (await history(sid, project.path)).items
  // Read the live run only after the await, so no event can slip between the snapshot and the subscription.
  const run = runs.get(sid)
  fn({ t: 'snapshot', items: run?.items ?? disk, running: run?.running ?? false })
  let set = listeners.get(sid)
  if (!set) listeners.set(sid, (set = new Set()))
  set.add(fn)
  return () => {
    set.delete(fn)
    if (!set.size) listeners.delete(sid)
  }
}

export async function sessions(project: Project): Promise<SessionInfo[]> {
  const disk = await listSessions({ dir: project.path, includeWorktrees: false, limit: 100 })
  const out: SessionInfo[] = disk.map((s) => ({
    id: s.sessionId,
    title: s.customTitle ?? s.summary,
    updatedAt: s.lastModified,
    running: runs.get(s.sessionId)?.running ?? false,
  }))
  // A session that has only just started is not on disk yet.
  for (const [id, run] of runs) {
    if (run.project.id !== project.id || out.some((s) => s.id === id)) continue
    const first = run.items.find((item) => item.kind === 'user')
    out.push({ id, title: first?.text.slice(0, 80) ?? '', updatedAt: Date.now(), running: run.running })
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

const CHAT_DIR = join(store.DIR, 'chat')
const CHAT_TOOLS = ['WebSearch', 'WebFetch']
const CHAT_SYSTEM = 'You are Claude, having a conversation in a chat app. You can search the web and read pages; you have no other tools here.'

/**
 * The agent only takes a prompt, not a history, so earlier turns travel inside it. Tags keep them apart
 * from what the person is asking now.
 */
function chatPrompt(messages: ChatBody['messages']): Part[] {
  const parts: Part[] = []
  const add = (text: string, images: Image[] = []) => {
    const before = parts.at(-1)
    if (before?.type === 'text') before.text += text
    else if (text) parts.push({ type: 'text', text })
    parts.push(...images.map(imagePart))
  }
  const last = messages.at(-1)!
  if (messages.length > 1) {
    add('<conversation_so_far>\n')
    // A turn's images sit right after its opening tag, so it is clear whose they are.
    for (const m of messages.slice(0, -1)) {
      add(`<${m.role}>\n`, m.images)
      add(`${m.text}\n</${m.role}>\n`)
    }
    add('</conversation_so_far>\n\n')
  }
  // Images go ahead of the question about them.
  if (last.images?.length) parts.push(...last.images.map(imagePart))
  add(last.text)
  return parts
}

/**
 * Answers one Chat mode turn with the Claude Code login. The model gets web search and page reading and
 * nothing else: no files, no shell, no project settings. Nothing is saved on this machine, since the web
 * app keeps the conversation.
 */
export async function chat(body: ChatBody, emit: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
  mkdirSync(CHAT_DIR, { recursive: true })
  const abortController = new AbortController()
  signal.addEventListener('abort', () => abortController.abort())
  const system = [body.system?.trim() || CHAT_SYSTEM]
  if (body.messages.length > 1) system.push('Earlier turns of this conversation are inside <conversation_so_far>. Reply to the message after it.')
  let failed = false
  let wrote = false
  const parts = chatPrompt(body.messages)
  // A prompt with images has to go in as a message; a string cannot carry them.
  const prompt = parts.every((part) => part.type === 'text')
    ? parts.map((part) => part.text).join('')
    : (async function* (): AsyncGenerator<SDKUserMessage> {
        yield { type: 'user', message: { role: 'user', content: parts }, parent_tool_use_id: null, session_id: '' }
      })()
  try {
    const q = query({
      prompt,
      options: {
        cwd: CHAT_DIR,
        tools: CHAT_TOOLS,
        allowedTools: CHAT_TOOLS,
        // Anything that is not on that list is refused instead of asked about: nobody is there to answer.
        permissionMode: 'dontAsk',
        strictMcpConfig: true,
        settingSources: [],
        persistSession: false,
        systemPrompt: system.join('\n\n'),
        maxTurns: 12,
        includePartialMessages: true,
        // The account's claude.ai connectors would otherwise come along as tools.
        env: { ...envFor('login'), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' },
        abortController,
        ...(body.model ? { model: body.model } : {}),
        ...executable,
      },
    })
    for await (const m of q) {
      if (m.type === 'stream_event') {
        const e = m.event
        if (e.type === 'content_block_start' && e.content_block.type === 'text' && wrote) {
          // What it said before a search and what it says after are separate paragraphs.
          emit({ t: 'delta', text: '\n\n' })
        } else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
          wrote = true
          emit({ t: 'delta', text: e.delta.text })
        }
      } else if (m.type === 'assistant' && !m.error) {
        for (const b of blocksOf(m.message)) {
          if (b.type !== 'tool_use' || (b.name !== 'WebSearch' && b.name !== 'WebFetch')) continue
          const input = b.input as { query?: string; url?: string }
          emit({ t: 'tool', name: b.name, detail: String(input.query ?? input.url ?? '') })
        }
      } else if (m.type === 'assistant' && m.error === 'authentication_failed') {
        failed = true
        markLogin(true)
        emit({ t: 'error', code: 'auth', text: resultText(blocksOf(m.message)) })
      } else if (m.type === 'result' && !failed) {
        if (m.subtype !== 'success') emit({ t: 'error', text: m.errors.join('\n') || m.subtype })
        else if (m.is_error) emit({ t: 'error', text: m.result })
        else emit({ t: 'done' })
      }
    }
  } catch (e) {
    if (!signal.aborted) emit({ t: 'error', text: e instanceof Error ? e.message : String(e) })
  }
}
