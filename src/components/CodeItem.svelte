<script lang="ts">
  import Message from './Message.svelte'
  import QuestionForm from './QuestionForm.svelte'
  import { answer } from '../lib/code.svelte'
  import { t } from '../lib/i18n'
  import type { Item, Question } from '../lib/protocol'
  import { settings } from '../lib/settings.svelte'
  import { contentOf } from '../lib/types'

  let { item }: { item: Item } = $props()

  const BRIEF = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'skill', 'prompt']

  const questions = (input: unknown): Question[] => (input as { questions?: Question[] } | null)?.questions ?? []

  /** The one argument that says what a tool call is about, for the collapsed row. */
  function brief(input: unknown): string {
    if (!input || typeof input !== 'object') return ''
    const args = input as Record<string, unknown>
    if (Array.isArray(args.questions)) return questions(input)[0]?.question ?? ''
    const key = BRIEF.find((k) => typeof args[k] === 'string')
    return key ? (args[key] as string).split('\n')[0]!.slice(0, 200) : ''
  }

  function detail(input: unknown): string {
    const command = (input as { command?: unknown } | null)?.command
    return typeof command === 'string' ? command : JSON.stringify(input, null, 2)
  }

  const noop = () => {}
</script>

{#if item.kind === 'user'}
  <Message turn={{ id: item.id, msg: { role: 'user', content: contentOf(item.text, item.images) } }} onretry={noop} />
{:else if item.kind === 'text'}
  {#if item.text || item.streaming}
    <Message turn={{ id: item.id, msg: { role: 'assistant', content: item.text } }} live={item.streaming} onretry={noop} />
  {/if}
{:else if item.kind === 'tool' && item.name === 'AskUserQuestion' && item.ask === 'pending'}
  <QuestionForm id={item.id} questions={questions(item.input)} />
{:else if item.kind === 'tool'}
  <details class="tool" class:bad={item.error || item.ask === 'denied'} open={item.ask === 'pending'}>
    <summary>
      <b>{item.name}</b>
      <span>{brief(item.input)}</span>
      {#if item.ask === 'denied'}
        <em>{t.denied}</em>
      {:else if item.result === undefined && item.ask !== 'pending'}
        <i class="live"></i>
      {/if}
    </summary>
    <pre>{detail(item.input)}</pre>
    {#if item.result}<pre class="out">{item.result}</pre>{/if}
  </details>
  {#if item.ask === 'pending'}
    <div class="ask">
      {#if item.reason}<p class="muted small">{item.reason}</p>{/if}
      <button class="primary" onclick={() => answer(item.id, { allow: true })}>{t.allow}</button>
      <button class="ghost" onclick={() => answer(item.id, { allow: true, always: true })}>{t.allowAlways}</button>
      <button class="ghost" onclick={() => answer(item.id, { allow: false })}>{t.deny}</button>
    </div>
  {/if}
{:else if item.code === 'auth'}
  <p class="err">{settings.auth === 'login' ? `${t.loginOff} ${t.loginGuide}` : t.errAuth}</p>
{:else}
  <p class={item.error ? 'err' : 'muted small'}>{item.text}</p>
{/if}
