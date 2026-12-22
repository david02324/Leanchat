<script lang="ts">
  import { addProject } from '../lib/code.svelte'
  import { t } from '../lib/i18n'
  import type { DirList } from '../lib/protocol'
  import { api, errorText } from '../lib/server.svelte'

  let { onclose }: { onclose: () => void } = $props()

  let dialog = $state<HTMLDialogElement>()
  let list = $state<DirList | null>(null)
  let path = $state('')
  let error = $state('')

  $effect(() => dialog?.showModal())

  // Browses directories on the server, which is where the agent runs.
  async function go(to?: string) {
    try {
      list = await api<DirList>(`/fs${to ? `?path=${encodeURIComponent(to)}` : ''}`)
      path = list.path
      error = ''
    } catch (e) {
      error = errorText(e)
    }
  }
  void go()

  async function choose() {
    error = await addProject(path)
    if (!error) dialog?.close()
  }
</script>

<dialog bind:this={dialog} {onclose} onclick={(e) => e.target === dialog && dialog?.close()}>
  <form
    class="sheet"
    onsubmit={(e) => {
      e.preventDefault()
      void go(path)
    }}
  >
    <h2>{t.projectTitle}</h2>
    <input bind:value={path} aria-label={t.folder} autocomplete="off" autocapitalize="off" spellcheck="false" />
    <div class="dirs">
      {#if list?.parent}
        <button type="button" onclick={() => go(list!.parent!)}>..</button>
      {/if}
      {#each list?.dirs ?? [] as dir (dir.path)}
        <button type="button" onclick={() => go(dir.path)}>{dir.name}</button>
      {/each}
    </div>
    {#if error}<p class="err">{error}</p>{/if}
    <div class="row">
      <span class="grow"></span>
      <button type="button" class="ghost" onclick={() => dialog?.close()}>{t.cancel}</button>
      <button type="button" class="primary" onclick={choose}>{t.useFolder}</button>
    </div>
  </form>
</dialog>
