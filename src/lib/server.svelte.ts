import { t } from './i18n'
import { API_VERSION, type ServerInfo } from './protocol'
import { saveSettings, settings } from './settings.svelte'

// The optional LeanCode server: Code mode and cross-device chat sync both go through here.

/** `info` is set while a server is connected. */
export const server = $state({ info: null as ServerInfo | null })

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const errorText = (e: unknown): string => (e instanceof ApiError ? e.message : t.errServer)

interface Init {
  method?: string
  body?: unknown
  signal?: AbortSignal
}

async function request(url: string, key: string, path: string, init: Init = {}): Promise<Response> {
  const res = await fetch(`${url}/api${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${key}`, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  })
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, detail?.error ?? res.statusText)
  }
  return res
}

export async function api<T>(path: string, init?: Init): Promise<T> {
  return (await request(settings.serverUrl, settings.serverKey, path, init)).json() as Promise<T>
}

/** Reads a server-sent event stream with fetch, since EventSource cannot send the key. Resolves when it ends. */
export async function stream<T>(path: string, onEvent: (event: T) => void, signal: AbortSignal, init: Init = {}): Promise<void> {
  const res = await request(settings.serverUrl, settings.serverKey, path, { ...init, signal })
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += value
    let end: number
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      if (frame.startsWith('data: ')) onEvent(JSON.parse(frame.slice(6)) as T)
    }
  }
}

const isLocal = (host: string) => host === 'localhost' || host === '[::1]' || host.startsWith('127.')

/** Checks the address and key against the server before saving them. Returns an error message, or '' on success. */
export async function connect(address: string, key: string): Promise<string> {
  let url: URL
  try {
    address = address.trim()
    // A bare host gets the scheme that can work: plain http is only reachable on this machine.
    if (!/^https?:\/\//.test(address)) address = `${isLocal(address.split(/[:/]/)[0]!) ? 'http' : 'https'}://${address}`
    url = new URL(address)
  } catch {
    return t.errServer
  }
  if (location.protocol === 'https:' && url.protocol === 'http:' && !isLocal(url.hostname)) return t.errInsecure

  const base = url.origin
  key = key.trim()
  try {
    const info = (await (await request(base, key, '/info')).json()) as ServerInfo
    if (info.version !== API_VERSION) return t.errVersion
    settings.serverUrl = base
    settings.serverKey = key
    saveSettings()
    server.info = info
    return ''
  } catch (e) {
    server.info = null
    return e instanceof ApiError && e.status === 401 ? t.errServerKey : t.errServer
  }
}

export function disconnect(): void {
  settings.serverUrl = settings.serverKey = ''
  saveSettings()
  server.info = null
}
