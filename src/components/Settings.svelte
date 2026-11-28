<script lang="ts">
  import { t } from '../lib/i18n'
  import { app, removeAllChats, saveSettings, setApiKey, settings } from '../lib/store.svelte'

  let dialog = $state<HTMLDialogElement>()
  let key = $state(settings.apiKey)
  let system = $state(settings.system)
  let error = $state('')
  let busy = $state(false)

  $effect(() => dialog?.showModal())

  async function save(e: SubmitEvent) {
    e.preventDefault()
    if (busy) return
    if (key.trim() !== settings.apiKey) {
      busy = true
      error = await setApiKey(key)
      busy = false
      if (error) return
    }
    settings.system = system
    saveSettings()
    dialog?.close()
  }

  function wipe() {
    if (!confirm(t.confirmDeleteAll)) return
    void removeAllChats()
    dialog?.close()
  }
</script>

<!-- A click on the backdrop lands on the dialog element itself. -->
<dialog
  bind:this={dialog}
  onclose={() => (app.settings = false)}
  onclick={(e) => e.target === dialog && dialog?.close()}
>
  <form class="sheet" onsubmit={save}>
    <h2>{t.settings}</h2>

    <label>
      <span>{t.apiKey}</span>
      <input type="password" bind:value={key} placeholder="sk-ant-…" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    {#if error}<p class="err">{error}</p>{/if}

    <label>
      <span>{t.system}</span>
      <textarea bind:value={system} rows="4" placeholder={t.systemHint}></textarea>
    </label>

    <p class="muted small">{t.keyHelp} {t.localOnly}</p>

    <div class="row">
      <button type="button" class="link danger" onclick={wipe}>{t.deleteAll}</button>
      <span class="grow"></span>
      <button type="button" class="ghost" onclick={() => dialog?.close()}>{t.cancel}</button>
      <button class="primary" disabled={busy}>{t.save}</button>
    </div>
  </form>
</dialog>
