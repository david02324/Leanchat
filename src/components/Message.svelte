<script lang="ts">
  import { t } from '../lib/i18n'
  import { md, renderMd } from '../lib/markdown.svelte'
  import { imageUrl } from '../lib/image'
  import { imagesOf, textOf, type Turn } from '../lib/types'

  let {
    turn,
    live = false,
    canRetry = false,
    onretry,
  }: { turn: Turn; live?: boolean; canRetry?: boolean; onretry: () => void } = $props()

  const isUser = $derived(turn.msg.role === 'user')
  const text = $derived(textOf(turn.msg.content))
  const images = $derived(isUser ? imagesOf(turn.msg.content) : [])
  const html = $derived(!isUser && md.ready ? renderMd(text) : null)
  const notice = $derived(
    turn.stopReason === 'max_tokens'
      ? t.truncated
      : turn.stopReason === 'refusal'
        ? t.refused
        : turn.stopReason === 'aborted'
          ? t.aborted
          : '',
  )

  let copied = $state(false)

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      return false
    }
  }

  async function copyAll() {
    if (!(await copy(text))) return
    copied = true
    setTimeout(() => (copied = false), 1200)
  }

  // Code-block copy buttons live inside rendered markdown, so one delegated handler serves them all.
  async function onMdClick(e: MouseEvent) {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]')
    const code = button?.closest('.code')?.querySelector('code')
    if (!button || !code || !(await copy(code.textContent ?? ''))) return
    button.classList.add('done')
    setTimeout(() => button.classList.remove('done'), 1200)
  }
</script>

<article class="msg" class:user={isUser}>
  {#if isUser}
    {#if images.length}
      <div class="pics">
        {#each images as image, i (i)}<img src={imageUrl(image)} alt={t.image} />{/each}
      </div>
    {/if}
    {#if text}<div class="bubble">{text}</div>{/if}
  {:else}
    {#if html !== null}
      <div class="md" role="presentation" onclick={onMdClick}>{@html html}</div>
    {:else if text}
      <div class="md plain">{text}</div>
    {/if}
    {#if live && !text}
      <div class="dots" aria-label="…"><i></i><i></i><i></i></div>
    {/if}
    {#if live && turn.status}<p class="muted small status">{turn.status}</p>{/if}
    {#if turn.error}<p class="err">{turn.error}</p>{/if}
    {#if notice}<p class="muted small">{notice}</p>{/if}
    {#if !live}
      <div class="acts">
        {#if text}
          <button class="link" onclick={copyAll}>{copied ? t.copied : t.copy}</button>
        {/if}
        {#if canRetry}
          <button class="link" onclick={onretry}>{t.retry}</button>
        {/if}
      </div>
    {/if}
  {/if}
</article>
