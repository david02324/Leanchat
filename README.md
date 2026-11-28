# Leanchat

A lean, serverless chat UI for the Claude API. Bring your own key.

**https://david02324.github.io/Leanchat/**

- **No server.** A static page. Your API key and chats stay in your browser, and requests go straight to the Claude API.
- **Fast.** About 30 kB (gzip) to first paint. The Claude SDK and the markdown renderer load afterwards, in idle time.
- **Installable.** Works as a PWA on desktop and mobile, and the app shell loads offline.
- **Simple.** Chat list, model picker, streaming replies, markdown, an optional system prompt. That is all.

## Develop

```sh
npm install
npm run dev      # local dev server
npm run check    # type-check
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

The API key and settings live in `localStorage`; chats live in IndexedDB. Anyone with access to this
browser profile can read them, so use a key with a spend limit.

## Planned: cross-device sync

Not built yet, but the data model is ready for it:

- Each chat is one self-contained document (metadata + turns) with an `updatedAt` timestamp.
- Deleting a chat leaves a tombstone (`deletedAt`) so the deletion can propagate.
- All persistence goes through `src/lib/db.ts`, so a sync backend is one more module beside it.

The intended backend is the user's own cloud storage, with no server in between: one JSON file per
chat, merged by last write wins. Dropbox fits best, because its PKCE flow gives a browser-only app a
long-lived refresh token.
