import type { AuthMode, PermissionMode } from './protocol'

export function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback
  } catch {
    return fallback
  }
}

export function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage can be unavailable (private mode, quota); the app still works for this session.
  }
}

const LS_SETTINGS = 'leanchat:settings'

export const settings = $state(
  read(LS_SETTINGS, {
    /** Whose credential pays: this browser's API key, or the Claude Code login on the server machine. */
    auth: 'apiKey' as AuthMode,
    apiKey: '',
    model: 'claude-opus-5-5',
    system: '',
    /** A LeanCode server to connect to. Empty means the app runs on its own. */
    serverUrl: '',
    serverKey: '',
    mode: 'chat' as 'chat' | 'code',
    projectId: '',
    permissionMode: 'default' as PermissionMode,
    /** Model for Code mode; '' follows Claude Code's own setting. */
    codeModel: '',
  }),
)

export function saveSettings(): void {
  write(LS_SETTINGS, settings)
}
