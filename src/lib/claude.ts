import type Anthropic from '@anthropic-ai/sdk'
import { t } from './i18n'

// The SDK is loaded on demand so it never blocks first paint.
let mod: Promise<typeof import('@anthropic-ai/sdk')> | undefined
const sdk = () => (mod ??= import('@anthropic-ai/sdk'))

export function preload(): void {
  void sdk()
}

let client: Anthropic | undefined
let clientKey = ''

async function getClient(apiKey: string): Promise<Anthropic> {
  if (!client || clientKey !== apiKey) {
    const { default: Anthropic } = await sdk()
    // Bring-your-own-key: the key lives only in this browser and goes straight to the API.
    client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
    clientKey = apiKey
  }
  return client
}

export interface ModelInfo {
  id: string
  name: string
  maxTokens: number | null
}

export async function listModels(apiKey: string): Promise<ModelInfo[]> {
  const c = await getClient(apiKey)
  const out: ModelInfo[] = []
  for await (const m of c.models.list({ limit: 100 })) {
    out.push({ id: m.id, name: m.display_name, maxTokens: m.max_tokens })
  }
  return out
}

export interface StreamOptions {
  apiKey: string
  model: string
  maxTokens: number
  system: string
  messages: Anthropic.MessageParam[]
  signal: AbortSignal
  onText: (delta: string) => void
}

export async function streamReply(o: StreamOptions): Promise<Anthropic.Message> {
  const c = await getClient(o.apiKey)
  const stream = c.messages.stream(
    {
      model: o.model,
      max_tokens: o.maxTokens,
      // Each turn resends the whole conversation; caching makes the repeated prefix cheap.
      cache_control: { type: 'ephemeral' },
      ...(o.system ? { system: o.system } : {}),
      messages: o.messages,
    },
    { signal: o.signal },
  )
  stream.on('text', o.onText)
  return stream.finalMessage()
}

export async function isAuthError(e: unknown): Promise<boolean> {
  const { default: Anthropic } = await sdk()
  return e instanceof Anthropic.AuthenticationError
}

export async function describeError(e: unknown): Promise<string> {
  const { default: Anthropic } = await sdk()
  if (e instanceof Anthropic.AuthenticationError) return t.errAuth
  if (e instanceof Anthropic.PermissionDeniedError) return t.errPermission
  if (e instanceof Anthropic.RateLimitError) return t.errRate
  if (e instanceof Anthropic.OverloadedError) return t.errOverloaded
  if (e instanceof Anthropic.APIConnectionError) return t.errNetwork
  if (e instanceof Anthropic.APIError) return `${e.status ?? ''} ${e.message}`.trim()
  return e instanceof Error ? e.message : String(e)
}
