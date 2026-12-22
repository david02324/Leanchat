<script lang="ts">
  import { code, loadAccount } from '../lib/code.svelte'
  import { t } from '../lib/i18n'
  import { disconnect, server } from '../lib/server.svelte'
  import { app, connectServer, removeAllChats, saveSettings, setApiKey, settings } from '../lib/store.svelte'

  let dialog = $state<HTMLDialogElement>()
  let auth = $state(settings.auth)
  let checking = $state(false)
  let key = $state(settings.apiKey)
  let system = $state(settings.system)
  let serverUrl = $state(settings.serverUrl)
  let serverKey = $state(settings.serverKey)
  let error = $state('')
  let serverError = $state('')
  let busy = $state(false)

  $effect(() => dialog?.showModal())

  // The login can change outside the app (someone ran /login on the server), so ask again rather than trust the cache.
  async function checkLogin() {
    if (!server.info || checking) return
    checking = true
    await loadAccount(true)
    checking = false
  }
  if (settings.auth === 'login') void checkLogin()

  function pick(next: typeof auth) {
    auth = next
    if (next === 'login') void checkLogin()
  }

  async function save(e: SubmitEvent) {
    e.preventDefault()
    if (busy) return
    if (auth === 'apiKey' && key.trim() !== settings.apiKey) {
      busy = true
      error = await setApiKey(key)
      busy = false
      if (error) return
    }
    const url = serverUrl.trim()
    if (!url) {
      if (settings.serverUrl) disconnect()
    } else if (url !== settings.serverUrl || serverKey.trim() !== settings.serverKey || !server.info) {
      busy = true
      serverError = await connectServer(url, serverKey)
      busy = false
      if (serverError) return
    }
    settings.auth = auth
    settings.system = system
    saveSettings()
    if (auth === 'login') void loadAccount(true)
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

    <div class="field">
      <span>{t.authMode}</span>
      <div class="tabs">
        <button type="button" class:on={auth === 'apiKey'} aria-pressed={auth === 'apiKey'} onclick={() => pick('apiKey')}>{t.authKey}</button>
        <button type="button" class:on={auth === 'login'} aria-pressed={auth === 'login'} onclick={() => pick('login')}>{t.authLogin}</button>
      </div>
    </div>

    {#if auth === 'apiKey'}
      <label>
        <span>{t.apiKey}</span>
        <input type="password" bind:value={key} placeholder="sk-ant-…" autocomplete="off" autocapitalize="off" spellcheck="false" />
      </label>
      {#if error}<p class="err">{error}</p>{/if}
    {:else if !server.info}
      <p class="err">{t.loginNeedsServer}</p>
    {:else if checking || !code.account}
      <p class="muted small">{t.loginChecking}</p>
    {:else if code.account.login.ok}
      <p class="ok">{t.loginOk}{[code.account.login.plan, code.account.login.email].filter(Boolean).map((v) => ` · ${v}`).join('')}</p>
    {:else}
      <p class="err">{t.loginOff}</p>
      <p class="muted small">{t.loginGuide} <button type="button" class="link" onclick={checkLogin}>{t.recheck}</button></p>
    {/if}

    <label>
      <span>{t.system}</span>
      <textarea bind:value={system} rows="4" placeholder={t.systemHint}></textarea>
    </label>

    <p class="muted small">{auth === 'apiKey' ? `${t.keyHelp} ` : ''}{t.localOnly}</p>

    <label>
      <span>{t.serverUrl}</span>
      <input bind:value={serverUrl} placeholder="https://…" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    <label>
      <span>{t.serverKey}</span>
      <input type="password" bind:value={serverKey} autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    {#if serverError}
      <p class="err">{serverError}</p>
    {:else}
      <p class="muted small">{server.info ? t.serverOn : t.serverHelp}</p>
    {/if}

    <div class="row">
      <button type="button" class="link danger" onclick={wipe}>{t.deleteAll}</button>
      <span class="grow"></span>
      <button type="button" class="ghost" onclick={() => dialog?.close()}>{t.cancel}</button>
      <button class="primary" disabled={busy}>{t.save}</button>
    </div>
  </form>
</dialog>
