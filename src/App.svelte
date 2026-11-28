<script lang="ts">
  import Message from './components/Message.svelte'
  import Settings from './components/Settings.svelte'
  import { t } from './lib/i18n'
  import {
    app,
    init,
    newChat,
    openChat,
    regenerate,
    removeChat,
    saveSettings,
    send,
    setApiKey,
    settings,
    stop,
  } from './lib/store.svelte'

  // On touch keyboards Enter inserts a newline; sending is the button's job.
  const touch = matchMedia('(pointer: coarse)').matches

  let draft = $state('')
  let keyDraft = $state('')
  let keyError = $state('')
  let keyBusy = $state(false)
  let scroller = $state<HTMLElement>()
  let input = $state<HTMLTextAreaElement>()
  let keyInput = $state<HTMLInputElement>()
  let stick = true

  const busy = $derived(app.streamingId !== null)
  const busyHere = $derived(busy && app.streamingId === app.currentId)

  void init()

  // Focus the composer (or the key field) the moment it exists: on load and after a key is saved.
  // Anything typed into index.html's #early textarea before the bundle loaded is carried over.
  $effect(() => {
    const target = input ?? keyInput
    if (!target) return
    const early = document.getElementById('early') as HTMLTextAreaElement | null
    if (early) {
      if (input && early.value) draft = input.value = early.value
      early.remove()
    }
    if (!touch) target.focus()
  })

  // Follow the reply as it grows, unless the user has scrolled up to read.
  $effect(() => {
    const last = app.turns.at(-1)
    void last?.msg.content
    void app.turns.length
    if (stick && scroller) scroller.scrollTop = scroller.scrollHeight
  })

  $effect(() => {
    void draft
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  })

  function onScroll() {
    if (scroller) stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
  }

  function submit() {
    if (!draft.trim() || busy) return
    const text = draft
    draft = ''
    stick = true
    void send(text)
  }

  function onKeydown(e: KeyboardEvent) {
    // isComposing/229: Enter that confirms an IME composition (Korean, Japanese…) must not send.
    if (e.key !== 'Enter' || e.shiftKey || touch || e.isComposing || e.keyCode === 229) return
    e.preventDefault()
    submit()
  }

  async function submitKey(e: SubmitEvent) {
    e.preventDefault()
    if (!keyDraft.trim() || keyBusy) return
    keyBusy = true
    keyError = await setApiKey(keyDraft)
    keyBusy = false
    if (!keyError) keyDraft = ''
  }

  function pick(id: string) {
    stick = true
    void openChat(id)
  }

  function start() {
    newChat()
    if (!touch) input?.focus()
  }

  function remove(id: string) {
    if (confirm(t.confirmDelete)) void removeChat(id)
  }
</script>

<div class="app" class:open={app.sidebar}>
  <aside class="side">
    <div class="side-top">
      <strong class="brand">Leanchat</strong>
      <button class="icon" onclick={start} aria-label={t.newChat} title={t.newChat}>
        <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </div>
    <nav class="chats">
      {#each app.chats as chat (chat.id)}
        <div class="chat" class:active={chat.id === app.currentId}>
          <button class="chat-open" onclick={() => pick(chat.id)}>{chat.title}</button>
          <button class="icon chat-del" onclick={() => remove(chat.id)} aria-label={t.deleteChat} title={t.deleteChat}>
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      {:else}
        <p class="muted pad">{t.noChats}</p>
      {/each}
    </nav>
    <button class="side-foot" onclick={() => ((app.settings = true), (app.sidebar = false))}>
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" /></svg>
      {t.settings}
    </button>
  </aside>
  <button class="scrim" onclick={() => (app.sidebar = false)} aria-label={t.menu} tabindex="-1"></button>

  <main>
    <header class="top">
      <button class="icon menu" onclick={() => (app.sidebar = true)} aria-label={t.menu} title={t.menu}>
        <svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
      </button>
      <select class="model" bind:value={settings.model} onchange={saveSettings} aria-label={t.model}>
        {#if !app.models.some((m) => m.id === settings.model)}
          <option value={settings.model}>{settings.model}</option>
        {/if}
        {#each app.models as m (m.id)}
          <option value={m.id}>{m.name}</option>
        {/each}
      </select>
      <span class="grow"></span>
      <button class="icon menu" onclick={start} aria-label={t.newChat} title={t.newChat}>
        <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </header>

    {#if !settings.apiKey}
      <div class="scroll center">
        <form class="card" onsubmit={submitKey}>
          <h1>{t.keyTitle}</h1>
          <input
            type="password"
            bind:this={keyInput}
            bind:value={keyDraft}
            placeholder="sk-ant-…"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            aria-label={t.apiKey}
          />
          {#if keyError}<p class="err">{keyError}</p>{/if}
          <button class="primary" disabled={!keyDraft.trim() || keyBusy}>{t.keyStart}</button>
          <p class="muted small">{t.keyHelp}</p>
          <a class="small" href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">{t.keyGet} ↗</a>
        </form>
      </div>
    {:else}
      <div class="scroll" class:center={!app.turns.length} bind:this={scroller} onscroll={onScroll}>
        {#if app.turns.length}
          <div class="col">
            {#each app.turns as turn, i (turn.id)}
              <Message
                {turn}
                live={busyHere && i === app.turns.length - 1}
                canRetry={!busy && i === app.turns.length - 1}
                onretry={regenerate}
              />
            {/each}
          </div>
        {:else}
          <p class="hello">{t.empty}</p>
        {/if}
      </div>

      <div class="composer">
        <div class="box">
          <textarea
            bind:this={input}
            bind:value={draft}
            onkeydown={onKeydown}
            rows="1"
            placeholder={t.placeholder}
            aria-label={t.placeholder}
          ></textarea>
          {#if busyHere}
            <button class="round" onclick={stop} aria-label={t.stop} title={t.stop}>
              <svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" class="fill" /></svg>
            </button>
          {:else}
            <button class="round" onclick={submit} disabled={!draft.trim() || busy} aria-label={t.send} title={t.send}>
              <svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </main>
</div>

{#if app.settings}<Settings />{/if}
