// marked + DOMPurify are loaded on demand; until they arrive, messages render as plain text.

export const md = $state({ ready: false })

let render: ((src: string) => string) | undefined
let loading: Promise<void> | undefined

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function loadMarkdown(): Promise<void> {
  return (loading ??= (async () => {
    const [{ Marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')])
    const marked = new Marked({ gfm: true, breaks: true })
    marked.use({
      renderer: {
        code({ text, lang }) {
          const label = escapeHtml((lang ?? '').split(/\s/)[0] ?? '')
          return `<div class="code"><div class="code-bar"><span>${label}</span><button type="button" class="code-copy" data-copy></button></div><pre><code>${escapeHtml(text)}</code></pre></div>`
        },
      },
    })
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank')
        node.setAttribute('rel', 'noopener noreferrer')
      }
    })
    render = (src) => DOMPurify.sanitize(marked.parse(src, { async: false }))
    md.ready = true
  })())
}

export function renderMd(src: string): string | null {
  return render ? render(src) : null
}
