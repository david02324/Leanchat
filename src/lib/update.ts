import { registerSW } from 'virtual:pwa-register'

/**
 * Keeps an installed app current. A phone resumes a PWA instead of relaunching it, so nothing ever
 * navigates: the check for a new version has to be asked for, and the page reloaded onto it.
 * `busy` holds the reload back while it would cost the user something.
 */
export function watchUpdates(busy: () => boolean): void {
  let waiting = false
  const apply = () => {
    if (waiting && !busy()) void reload(true)
  }
  const reload = registerSW({
    immediate: true,
    onNeedRefresh() {
      waiting = true
      apply()
    },
    onRegisteredSW(_url, registration) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return
        void registration?.update()
        apply()
      })
    },
  })
}
