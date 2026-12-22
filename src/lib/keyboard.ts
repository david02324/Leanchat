/**
 * iOS lays the on-screen keyboard over the page and scrolls the whole page up to reveal the focused
 * field, which pushes the header off screen. While the keyboard is open, fit the app to the part of
 * the screen that is still visible instead, so only the composer moves.
 */
export function watchKeyboard(): void {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  const fit = () => {
    // A keyboard hides far more than browser chrome ever does.
    const open = window.innerHeight - view.height > 120
    root.classList.toggle('kb', open)
    if (!open) return
    root.style.setProperty('--kb-height', `${view.height}px`)
    root.style.setProperty('--kb-top', `${view.offsetTop}px`)
  }
  view.addEventListener('resize', fit)
  view.addEventListener('scroll', fit)
}
