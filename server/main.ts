import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync, watchFile } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { API_VERSION, connectCode, IMAGE_TYPES, type ChatBody, type Image, type DirList, type PermissionMode, type Project, type SendBody, type ServerInfo } from '../src/lib/protocol.ts'
import * as agent from './agent.ts'
import * as store from './store.ts'

const { values: args } = parseArgs({
  options: {
    port: { type: 'string', default: '4317' },
    host: { type: 'string', default: '127.0.0.1' },
    // Serve the web app from this server too, and accept no other origin.
    standalone: { type: 'boolean', default: false },
    // Pages allowed to connect when not standalone.
    origin: { type: 'string', multiple: true, default: ['https://leanchat.duckdns.org'] },
    // Serve HTTPS itself from this certificate chain and private key (PEM files), instead of sitting behind a proxy.
    cert: { type: 'string' },
    key: { type: 'string' },
    // The address people reach the server at, for the link printed at startup.
    url: { type: 'string' },
  },
})

const DIST = resolve(import.meta.dirname, '../dist')
if (args.standalone && !existsSync(join(DIST, 'index.html'))) {
  console.error('--standalone serves the built web app, and dist/ is missing. Run `npm run build` first.')
  process.exit(1)
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function authed(req: IncomingMessage): boolean {
  const header = req.headers.authorization ?? ''
  const got = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '')
  const want = Buffer.from(store.key)
  return got.length === want.length && timingSafeEqual(got, want)
}

async function body<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    if ((size += chunk.length) > 32 * 1024 * 1024) throw new HttpError(413, 'Request too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
  } catch {
    throw new HttpError(400, 'Invalid JSON')
  }
}

function directory(path: string): string {
  const full = resolve(path.replace(/^~(?=$|\/)/, homedir()))
  try {
    const real = realpathSync(full)
    if (statSync(real).isDirectory()) return real
  } catch {
    // Reported below.
  }
  throw new HttpError(400, `Not a directory: ${full}`)
}

function listDir(path: string | null): DirList {
  const dir = directory(path || homedir())
  const dirs = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => ({ name: entry.name, path: join(dir, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { path: dir, parent: dirname(dir) === dir ? null : dirname(dir), dirs }
}

function project(id: string): Project {
  const found = store.listProjects().find((p) => p.id === id)
  if (!found) throw new HttpError(404, 'Unknown project')
  return found
}

const MODES: PermissionMode[] = ['default', 'acceptEdits', 'auto', 'plan']

function images(input: unknown): Image[] {
  if (input === undefined) return []
  const ok = Array.isArray(input) && input.every((image) => IMAGE_TYPES.includes(image?.type) && typeof image.data === 'string')
  if (!ok) throw new HttpError(400, 'Invalid image')
  return input.map((image: Image) => ({ type: image.type, data: image.data }))
}

function message(input: { text?: unknown; images?: unknown; mode?: unknown; model?: unknown; auth?: unknown; apiKey?: unknown }): SendBody {
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  const pics = images(input.images)
  if (!text && !pics.length) throw new HttpError(400, 'Empty message')
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  if (input.auth !== 'login' && !apiKey) throw new HttpError(400, 'API key mode needs an API key')
  return {
    ...(input.auth === 'login' ? { auth: 'login' } : { auth: 'apiKey', apiKey }),
    text,
    images: pics,
    mode: MODES.find((mode) => mode === input.mode) ?? 'default',
    model: typeof input.model === 'string' && /^[\w.[\]-]{0,64}$/.test(input.model) ? input.model : '',
  }
}

function answers(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== 'object') return
  const entries = Object.entries(input).filter((e): e is [string, string] => typeof e[1] === 'string')
  return Object.fromEntries(entries)
}

/** Returns the JSON to send, or undefined when the handler has taken over the response. */
async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
  const method = req.method ?? 'GET'
  const path = url.pathname.slice('/api'.length)
  let m: RegExpMatchArray | null

  if (path === '/info' && method === 'GET') {
    return { version: API_VERSION, home: homedir(), standalone: args.standalone } satisfies ServerInfo
  }
  if (path === '/fs' && method === 'GET') return listDir(url.searchParams.get('path'))
  if (path === '/account' && method === 'GET') return agent.account(url.searchParams.has('fresh'))
  if (path === '/chat' && method === 'POST') {
    const b = await body<ChatBody>(req)
    const ok =
      Array.isArray(b?.messages) &&
      b.messages.length > 0 &&
      b.messages.every((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.text === 'string') &&
      b.messages.at(-1)!.role === 'user'
    if (ok) for (const m of b.messages) m.images = images(m.images)
    if (!ok || (b.system !== undefined && typeof b.system !== 'string') || (b.model !== undefined && typeof b.model !== 'string')) {
      throw new HttpError(400, 'Invalid chat request')
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    await agent.chat(b, (event) => res.write(`data: ${JSON.stringify(event)}\n\n`), gone.signal)
    res.end()
    return
  }

  if (path === '/projects' && method === 'GET') return store.listProjects()
  if (path === '/projects' && method === 'POST') {
    const dir = directory(String((await body<{ path?: unknown }>(req)).path ?? ''))
    const existing = store.listProjects().find((p) => p.path === dir)
    if (existing) return existing
    const added: Project = { id: randomUUID(), path: dir, name: basename(dir) || dir }
    store.saveProjects([...store.listProjects(), added])
    return added
  }
  if ((m = path.match(/^\/projects\/([\w-]+)$/)) && method === 'DELETE') {
    // Forgets the directory here; the sessions Claude Code keeps for it are left alone.
    store.saveProjects(store.listProjects().filter((p) => p.id !== m![1]))
    return {}
  }

  if ((m = path.match(/^\/projects\/([\w-]+)\/sessions$/))) {
    const p = project(m[1]!)
    if (method === 'GET') return agent.sessions(p)
    if (method === 'POST') {
      return { id: await agent.send(p, null, message(await body(req))) }
    }
  }
  if ((m = path.match(/^\/projects\/([\w-]+)\/sessions\/([\w-]+)\/(stream|messages|interrupt)$/))) {
    const p = project(m[1]!)
    const sid = m[2]!
    if (m[3] === 'stream' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
      const stop = await agent.subscribe(sid, p, (event) => res.write(`data: ${JSON.stringify(event)}\n\n`))
      // Comment lines keep proxies from closing a quiet stream.
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
      res.on('close', () => {
        clearInterval(ping)
        stop()
      })
      return
    }
    if (m[3] === 'messages' && method === 'POST') {
      return { id: await agent.send(p, sid, message(await body(req))) }
    }
    if (m[3] === 'interrupt' && method === 'POST') {
      await agent.interrupt(sid)
      return {}
    }
  }
  if ((m = path.match(/^\/projects\/[\w-]+\/sessions\/([\w-]+)\/permissions\/([\w-]+)$/)) && method === 'POST') {
    const reply = await body<{ allow?: unknown; always?: unknown; answers?: unknown }>(req)
    if (!agent.answer(m[1]!, m[2]!, reply.allow === true, reply.always === true, answers(reply.answers))) {
      throw new HttpError(404, 'No such permission request')
    }
    return {}
  }

  if (path === '/chats' && method === 'GET') return store.listChats()
  if ((m = path.match(/^\/chats\/([\w-]{1,64})$/))) {
    if (method === 'GET') {
      const chat = store.getChat(m[1]!)
      if (!chat) throw new HttpError(404, 'Unknown chat')
      return chat
    }
    if (method === 'PUT') {
      const chat = await body<store.StoredChat>(req)
      if (chat?.meta?.id !== m[1] || typeof chat.meta.updatedAt !== 'number' || !Array.isArray(chat.turns)) {
        throw new HttpError(400, 'Invalid chat')
      }
      const newer = store.putChat(chat)
      if (newer) {
        res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Stale', meta: newer }))
        return
      }
      return {}
    }
  }
  throw new HttpError(404, 'Not found')
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

function serveStatic(res: ServerResponse, pathname: string): void {
  let file = resolve(DIST, `.${decodeURIComponent(pathname)}`)
  const inside = file === DIST || file.startsWith(DIST + sep)
  if (!inside || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html')
  // Hashed assets never change; everything else must be revalidated so an update shows up.
  const cache = pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cache })
  createReadStream(file).pipe(res)
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (!args.standalone) throw new HttpError(404, 'Not found')
      return serveStatic(res, url.pathname)
    }

    const origin = req.headers.origin
    if (!args.standalone && origin && args.origin.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
          'Access-Control-Allow-Headers': 'authorization, content-type',
          // A public page reaching a private address is asked for this as well.
          'Access-Control-Allow-Private-Network': 'true',
          'Access-Control-Max-Age': '86400',
        })
        return void res.end()
      }
    }

    if (!authed(req)) throw new HttpError(401, 'Wrong key')
    const result = await api(req, res, url)
    if (result !== undefined) res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status === 500) console.error(e)
    if (res.headersSent) return void res.end()
    const error = e instanceof Error ? e.message : String(e)
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }))
  }
}

const tls = args.cert && args.key ? { cert: args.cert, key: args.key } : null
const pems = () => ({ cert: readFileSync(tls!.cert), key: readFileSync(tls!.key) })

function serveTls() {
  const secure = createTlsServer(pems(), handle)
  // A renewed certificate is picked up without a restart, which would end running sessions.
  watchFile(tls!.cert, { interval: 60_000 }, () => {
    try {
      secure.setSecureContext(pems())
      console.log('Reloaded the TLS certificate')
    } catch (e) {
      console.error('Could not reload the TLS certificate', e)
    }
  })
  return secure
}

const server = tls ? serveTls() : createServer(handle)

server.listen(Number(args.port), args.host, () => {
  const scheme = tls ? 'https' : 'http'
  const local = args.url?.replace(/\/+$/, '') ?? `${scheme}://localhost:${args.port}`
  console.log(`LeanCode server listening on ${scheme}://${args.host}:${args.port}`)
  const code = connectCode(local, store.key)
  console.log(`Connect code: ${code}`)
  if (!args.standalone) console.log(`Accepting connections from ${args.origin.join(', ')}`)
  console.log(`Or open ${args.standalone ? local : args.origin[0]}/#connect=${code}`)
})
