/**
 * iOS lays the on-screen keyboard over the page and pans the whole page up to reveal the focused
 * field, which pushes the header off screen. While the keyboard is open, the app follows the part
 * of the screen that is still visible instead (see html.kb in app.css), so only the composer moves.
 */
export function watchKeyboard(): void {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  // The tallest the visible area has been at this width is the screen without a keyboard.
  // window.innerHeight is no reference: on iOS it can shrink along with the keyboard.
  let full = view.height
  let width = view.width
  let frame = 0

  const fit = () => {
    frame = 0
    if (view.width !== width) {
      width = view.width
      full = view.height
    }
    full = Math.max(full, view.height)
    // A keyboard hides far more than browser chrome ever does.
    const open = full - view.height > 120
    const opened = open && !root.classList.contains('kb')
    root.classList.toggle('kb', open)
    if (!open) return
    root.style.setProperty('--kb-height', `${view.height}px`)
    root.style.setProperty('--kb-top', `${view.offsetTop}px`)
    // The conversation just lost half its height: keep its end, which is what a reply is about, in view.
    if (opened) for (const el of document.querySelectorAll('.scroll')) el.scrollTop = el.scrollHeight
  }
  const schedule = () => {
    frame ||= requestAnimationFrame(fit)
  }

  view.addEventListener('resize', schedule)
  view.addEventListener('scroll', schedule)
}
