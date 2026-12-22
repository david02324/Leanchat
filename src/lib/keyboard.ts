/**
 * iOS lays the on-screen keyboard over the page and scrolls the whole page up to reveal the focused
 * field, which pushes the header off screen and can still leave the field covered. While the
 * keyboard is open, undo that scroll and fit the app to the part of the screen that is still
 * visible, so only the composer moves.
 */
export function watchKeyboard(): void {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  // The tallest the visible area has been at this width is the screen without a keyboard.
  // window.innerHeight is no reference: on iOS it can shrink along with the keyboard.
  let full = view.height
  let width = view.width

  const fit = () => {
    if (view.width !== width) {
      width = view.width
      full = view.height
    }
    full = Math.max(full, view.height)
    // A keyboard hides far more than browser chrome ever does.
    const open = full - view.height > 120
    root.classList.toggle('kb', open)
    if (!open) return
    if (window.scrollY || view.offsetTop) window.scrollTo(0, 0)
    root.style.setProperty('--kb-height', `${view.height}px`)
    root.style.setProperty('--kb-top', `${view.offsetTop}px`)
  }

  view.addEventListener('resize', fit)
  view.addEventListener('scroll', fit)
  // iOS scrolls the page a moment after the keyboard starts to move, without always saying so.
  const settle = () => [0, 100, 300, 600].forEach((ms) => setTimeout(fit, ms))
  document.addEventListener('focusin', settle)
  document.addEventListener('focusout', settle)
}
