<script lang="ts">
  import CodeItem from './components/CodeItem.svelte'
  import Message from './components/Message.svelte'
  import ProjectPicker from './components/ProjectPicker.svelte'
  import Settings from './components/Settings.svelte'
  import { code, interrupt, newSession, openSession, removeProject, selectProject, sendCode } from './lib/code.svelte'
  import { t } from './lib/i18n'
  import { imageUrl, readImage } from './lib/image'
  import { HOME_PROJECT, type Image, type Usage } from './lib/protocol'
  import { server } from './lib/server.svelte'
  import {
    app,
    connectServer,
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
  let images = $state<Image[]>([])
  let fileInput = $state<HTMLInputElement>()
  let keyDraft = $state('')
  let keyError = $state('')
  let keyBusy = $state(false)
  // First run: start with an API key, or connect to a LeanCode server that is already running.
  let onboard = $state<'key' | 'server'>('key')
  let serverDraft = $state('')
  let serverError = $state('')
  let scroller = $state<HTMLElement>()
  let input = $state<HTMLTextAreaElement>()
  let keyInput = $state<HTMLInputElement>()
  let picker = $state(false)
  let stick = true

  // Code mode exists only while a server is connected; without one this is the plain chat app.
  const codeMode = $derived(server.info !== null && settings.mode === 'code')
  // Chat mode answered by the server's Claude Code login instead of an API key in this browser.
  const loginChat = $derived(!codeMode && settings.auth === 'login' && server.info !== null)
  const busy = $derived(codeMode ? code.running : app.streamingId !== null)
  const busyHere = $derived(codeMode ? code.running : busy && app.streamingId === app.currentId)
  // Why the server cannot run Claude right now, if the sign-in is the reason.
  const authProblem = $derived(
    settings.auth === 'apiKey'
      ? settings.apiKey
        ? ''
        : t.codeNeedsKey
      : code.account && !code.account.login.ok
        ? `${t.loginOff} ${t.loginGuide}`
        : '',
  )
  const empty = $derived(codeMode ? !code.items.length : !app.turns.length)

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
    const item = code.items.at(-1)
    if (item?.kind === 'text') void item.text
    void code.items.length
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
    if ((!draft.trim() && !images.length) || busy || ((codeMode || loginChat) && authProblem)) return
    const text = draft
    const pics = $state.snapshot(images)
    draft = ''
    images = []
    stick = true
    void (codeMode ? sendCode(text, pics) : send(text, pics))
  }

  async function attach(files: Iterable<File>) {
    for (const file of files) {
      const image = await readImage(file)
      if (image) images.push(image)
    }
  }

  function onPaste(e: ClipboardEvent) {
    const data = e.clipboardData
    const files = [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))
    // Cells copied from a spreadsheet arrive as text with a picture of them alongside; the text is what was meant.
    if (!files.length || data?.types.includes('text/plain')) return
    e.preventDefault()
    void attach(files)
  }

  function onFiles(e: Event & { currentTarget: HTMLInputElement }) {
    void attach([...(e.currentTarget.files ?? [])])
    e.currentTarget.value = ''
  }

  function onKeydown(e: KeyboardEvent) {
    // isComposing/229: Enter that confirms an IME composition (Korean, Japanese…) must not send.
    if (e.key !== 'Enter' || e.shiftKey || touch || e.isComposing || e.keyCode === 229) return
    e.preventDefault()
    submit()
  }

  async function submitServer(e: SubmitEvent) {
    e.preventDefault()
    if (!serverDraft.trim() || keyBusy) return
    keyBusy = true
    serverError = await connectServer(serverDraft)
    keyBusy = false
    // Without an API key, Code mode is what the server is for.
    if (!serverError && !settings.apiKey) setMode('code')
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

  function pickSession(id: string) {
    stick = true
    app.sidebar = false
    openSession(id)
  }

  function start() {
    if (codeMode) newSession()
    else newChat()
    app.sidebar = false
    if (!touch) input?.focus()
  }

  function setMode(mode: 'chat' | 'code') {
    settings.mode = mode
    saveSettings()
  }

  function onProject(e: Event & { currentTarget: HTMLSelectElement }) {
    const value = e.currentTarget.value
    if (value !== '+') return void selectProject(value)
    // "Add project…" is an action, not a selection: put the real one back and open the picker.
    e.currentTarget.value = settings.projectId
    picker = true
  }

  const windowName = (w: Usage['windows'][number]) => (w.kind === 'model' ? w.name : w.kind === 'five_hour' ? t.use5h : t.use7d)

  function resetTime(at: number): string {
    const soon = at - Date.now() < 86_400_000
    return new Intl.DateTimeFormat(undefined, soon ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }).format(at)
  }

  function dropProject() {
    if (confirm(t.confirmRemoveProject)) void removeProject(settings.projectId)
  }

  function remove(id: string) {
    if (confirm(t.confirmDelete)) void removeChat(id)
  }
</script>

<div class="app" class:open={app.sidebar}>
  <aside class="side">
    <div class="side-top">
      <strong class="brand">Leanchat</strong>
      <button class="icon" onclick={start} aria-label={codeMode ? t.newSession : t.newChat} title={codeMode ? t.newSession : t.newChat}>
        <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </div>
    {#if server.info}
      <div class="tabs">
        <button class:on={!codeMode} aria-pressed={!codeMode} onclick={() => setMode('chat')}>{t.chat}</button>
        <button class:on={codeMode} aria-pressed={codeMode} onclick={() => setMode('code')}>{t.code}</button>
      </div>
    {/if}
    {#if codeMode}
      <div class="proj">
        <select class="model" value={settings.projectId} onchange={onProject} aria-label={t.project}>
          {#if !settings.projectId}<option value="">{t.noProjects}</option>{/if}
          {#each code.projects as p (p.id)}
            <option value={p.id}>{p.id === HOME_PROJECT ? t.homeProject : p.name}</option>
          {/each}
          <option value="+">{t.addProject}</option>
        </select>
        {#if settings.projectId && settings.projectId !== HOME_PROJECT}
          <button class="icon chat-del" onclick={dropProject} aria-label={t.removeProject} title={t.removeProject}>
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        {/if}
      </div>
      <nav class="chats">
        {#each code.sessions as session (session.id)}
          <div class="chat" class:active={session.id === code.sessionId}>
            <button class="chat-open" onclick={() => pickSession(session.id)}>
              {#if session.running}<i class="live"></i>{/if}{session.title}
            </button>
          </div>
        {:else}
          <p class="muted pad">{t.noSessions}</p>
        {/each}
      </nav>
    {:else}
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
    {/if}
    {#if codeMode && settings.auth === 'login' && code.account?.usage}
      <div class="usage">
        <p class="muted small">{t.usage}{code.account.usage.plan ? ` · ${code.account.usage.plan}` : ''}</p>
        {#each code.account.usage.windows as w (w.kind + (w.name ?? ''))}
          <div class="use">
            <span>{windowName(w)}</span>
            {#if w.resetsAt}<small class="muted">{t.resets} {resetTime(w.resetsAt)}</small>{/if}
            <b>{Math.round(w.used)}%</b>
            <div class="bar" class:hot={w.used >= 80}><i style:width="{Math.min(100, w.used)}%"></i></div>
          </div>
        {/each}
      </div>
    {/if}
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
      {#if codeMode}
        <select class="model" bind:value={settings.permissionMode} onchange={saveSettings} aria-label={t.permMode}>
          <option value="default">{t.permDefault}</option>
          <option value="acceptEdits">{t.permAcceptEdits}</option>
          <option value="auto">{t.permAuto}</option>
          <option value="plan">{t.permPlan}</option>
        </select>
      {/if}
      {#if codeMode || loginChat}
        <select class="model" bind:value={settings.codeModel} onchange={saveSettings} aria-label={t.model}>
          <option value="">{t.modelDefault}</option>
          {#each code.account?.models ?? [] as m (m.id)}
            <option value={m.id}>{m.name}</option>
          {/each}
          {#if settings.codeModel && !code.account?.models.some((m) => m.id === settings.codeModel)}
            <option value={settings.codeModel}>{settings.codeModel}</option>
          {/if}
        </select>
      {:else}
        <select class="model" bind:value={settings.model} onchange={saveSettings} aria-label={t.model}>
          {#if !app.models.some((m) => m.id === settings.model)}
            <option value={settings.model}>{settings.model}</option>
          {/if}
          {#each app.models as m (m.id)}
            <option value={m.id}>{m.name}</option>
          {/each}
        </select>
      {/if}
      <span class="grow"></span>
      <button class="icon menu" onclick={start} aria-label={codeMode ? t.newSession : t.newChat} title={codeMode ? t.newSession : t.newChat}>
        <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </header>

    {#if codeMode && !settings.projectId}
      <div class="scroll center">
        <div class="card">
          <h1>{t.projectTitle}</h1>
          <p class="muted">{t.projectHelp}</p>
          <button class="primary" onclick={() => (picker = true)}>{t.addProject}</button>
        </div>
      </div>
    {:else if !codeMode && settings.auth === 'login' && !server.info}
      <div class="scroll center">
        <div class="card">
          <p class="muted">{t.chatNeedsKey}</p>
          <button class="primary" onclick={() => (app.settings = true)}>{t.settings}</button>
        </div>
      </div>
    {:else if !codeMode && !loginChat && !settings.apiKey}
      <div class="scroll center">
        <div class="card">
          {#if !server.info}
            <div class="tabs">
              <button class:on={onboard === 'key'} aria-pressed={onboard === 'key'} onclick={() => (onboard = 'key')}>{t.authKey}</button>
              <button class:on={onboard === 'server'} aria-pressed={onboard === 'server'} onclick={() => (onboard = 'server')}>{t.onboardServer}</button>
            </div>
          {/if}
          {#if onboard === 'key' || server.info}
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
          {:else}
            <form class="card" onsubmit={submitServer}>
              <h1>{t.onboardServerTitle}</h1>
              <input
                type="password"
                bind:value={serverDraft}
                placeholder={t.serverCode}
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                aria-label={t.serverCode}
              />
              {#if serverError}<p class="err">{serverError}</p>{/if}
              <button class="primary" disabled={!serverDraft.trim() || keyBusy}>{t.connect}</button>
              <p class="muted small">{t.onboardServerHelp}</p>
            </form>
          {/if}
        </div>
      </div>
    {:else}
      <div class="scroll" class:center={empty} bind:this={scroller} onscroll={onScroll}>
        {#if codeMode && !empty}
          <div class="col">
            {#each code.items as item (item.id)}
              <CodeItem {item} />
            {/each}
          </div>
        {:else if !empty}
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
          <p class="hello">{codeMode ? t.emptyCode : t.empty}</p>
        {/if}
      </div>

      <div class="composer">
        {#if (codeMode || loginChat) && authProblem}
          <p class="err">{authProblem}</p>
        {:else if codeMode && code.error}
          <p class="err">{code.error}</p>
        {/if}
        <div class="box">
          <input type="file" accept="image/*" multiple hidden bind:this={fileInput} onchange={onFiles} />
          <button class="icon attach" onclick={() => fileInput?.click()} aria-label={t.attach} title={t.attach}>
            <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="M20 15l-4.5-4.5L7 19" /></svg>
          </button>
          <div class="entry">
            {#if images.length}
              <div class="thumbs">
                {#each images as image, i (image)}
                  <div class="thumb">
                    <img src={imageUrl(image)} alt={t.image} />
                    <button onclick={() => images.splice(i, 1)} aria-label={t.removeImage} title={t.removeImage}>
                      <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                  </div>
                {/each}
              </div>
            {/if}
            <textarea
              bind:this={input}
              bind:value={draft}
              onkeydown={onKeydown}
              onpaste={onPaste}
              rows="1"
              placeholder={t.placeholder}
              aria-label={t.placeholder}
            ></textarea>
          </div>
          {#if busyHere}
            <button class="round" onclick={codeMode ? interrupt : stop} aria-label={t.stop} title={t.stop}>
              <svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" class="fill" /></svg>
            </button>
          {:else}
            <button
              class="round"
              onclick={submit}
              disabled={(!draft.trim() && !images.length) || busy || ((codeMode || loginChat) && authProblem !== '')}
              aria-label={t.send}
              title={t.send}
            >
              <svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </main>
</div>

{#if app.settings}<Settings />{/if}
{#if picker}<ProjectPicker onclose={() => (picker = false)} />{/if}
