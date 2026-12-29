# Leanchat

A lean, serverless chat UI for the Claude API. Bring your own key.

**https://leanchat.duckdns.org/**

- **No server.** A static page. Your API key and chats stay in your browser, and requests go straight to the Claude API.
- **Fast.** About 39 kB (gzip) to first paint. The Claude SDK and the markdown renderer load afterwards, in idle time.
- **Installable.** Works as a PWA on desktop and mobile, and the app shell loads offline.
- **Simple.** Chat list, model picker, streaming replies, markdown, image attachments (pasted or picked), an optional system prompt. That is all.

## Develop

```sh
npm install
npm run dev      # local dev server
npm run check    # type-check the app and the server
npm run build    # static build in dist/
```

Pushing to `main` deploys `dist/` to GitHub Pages.

## How it works

| Concern | Where |
|---|---|
| API calls (`@anthropic-ai/sdk`, loaded on demand) | `src/lib/claude.ts` |
| Chat state and the streaming loop | `src/lib/store.svelte.ts` |
| Persistence (IndexedDB) | `src/lib/db.ts` |
| Markdown (marked + DOMPurify, loaded on demand) | `src/lib/markdown.svelte.ts` |
| Image attachments (shrunk in the browser to what the API uses) | `src/lib/image.ts` |

The API key and settings live in `localStorage`; chats live in IndexedDB. Anyone with access to this
browser profile can read them, so use a key with a spend limit. Deleting a chat leaves a tombstone
(`deletedAt`) so the deletion reaches other devices.

## LeanCode: the optional server

The static page is the whole app for chatting with an API key. Running the server in `server/` on your own
machine adds two things:

- **Code mode.** Pick a folder as a project and work in it with Claude Code, through the
  [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview). Sessions belong to the server, so a
  task keeps running when the tab closes, and any device can pick it up. Sessions started in the terminal with
  `claude` show up too.
  Permission prompts and Claude's questions are answered in the page, the model is picked per message (Fable,
  Opus or Sonnet), and with a claude.ai login the sidebar shows how much of the plan's limits is used.
- **Chat sync.** Chats are stored on the server as well and merged across devices, last write wins.

```sh
npm install
npm run server                  # connect from https://leanchat.duckdns.org
npm run build && npm run server -- --standalone   # or serve the web app from the server itself
```

The server prints a connect code, which holds its address and key, and a link that connects in one click.
Paste the code on first run or under Settings. It needs Node 22.18 or newer.

Settings chooses how the agent signs in:

- **API key.** The browser's key is sent along with each message and the agent runs on it.
- **Claude Code login.** The agent uses the login on the server machine: run `claude` there once and sign in
  with `/login`. Settings shows whether that login works, and Code mode says so when it does not.

On a machine with no browser to sign in from, run `claude setup-token` on one that is signed in and start
the server with the token it prints in `CLAUDE_CODE_OAUTH_TOKEN`. Plan usage is not shown with such a token.

An `ANTHROPIC_API_KEY` in the server's own environment is ignored either way, so it cannot quietly take over
from the login. With the login, Chat mode goes through the server too: the model can search the web and read pages but has
no other tools there, and nothing of the chat is kept on the server. With an API key, Chat mode calls the Claude API from the browser.

| Option | Default | |
|---|---|---|
| `--port` | `4317` | |
| `--host` | `127.0.0.1` | Keep it on loopback and put an HTTPS proxy such as Tailscale Serve in front. |
| `--standalone` | off | Serve `dist/` too, and refuse every other origin. |
| `--origin` | `https://leanchat.duckdns.org` | Page allowed to connect when not standalone. Repeatable. |
| `--cert`, `--key` | | PEM files to serve HTTPS from directly. A renewed certificate is reloaded without a restart. |
| `--url` | | The address the server is reached at, used in the link it prints. |

Reaching the server from another device needs an `https://` address: a page served over HTTPS cannot call
plain `http://`, except on localhost.

Where the Agent SDK ships no Claude Code build for the platform, set `LEANCODE_CLAUDE` to the path of one
to run instead. On Termux, for example, that is the `linux-arm64` build with its loader pointed at Termux's
glibc (`pkg install glibc-runner patchelf`), behind a wrapper that unsets `LD_PRELOAD`.

**The key is as good as a shell on that machine.** Anyone holding it can make the agent run commands there.
It is kept in `~/.leanchat/config.json`, next to the project list and synced chats.

| Concern | Where |
|---|---|
| HTTP API, auth, CORS, static files | `server/main.ts` |
| Agent sessions and permission prompts | `server/agent.ts` |
| Wire format shared with the web app | `src/lib/protocol.ts` |
| Code mode state | `src/lib/code.svelte.ts` |
| Chat sync | `src/lib/sync.ts` |
