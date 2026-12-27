// Runs before first paint so the page never flashes the wrong theme.
(() => {
  const KEY = 'daily-matrix-look'
  const root = document.documentElement
  function readTheme() {
    try {
      const stored = localStorage.getItem(KEY)
      if (stored === 'dark' || stored === 'light') return stored
    } catch {}
    return 'dark'
  }
  function applyTheme(theme) {
    root.setAttribute('data-theme', theme)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0B2117' : '#A3DEED')
    document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute('content', theme === 'dark' ? 'black-translucent' : 'default')
    for (const btn of document.querySelectorAll('[data-theme-toggle]')) btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to day' : 'Switch to night')
  }
  applyTheme(readTheme())
  document.addEventListener('DOMContentLoaded', () => applyTheme(readTheme()))
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-theme-toggle]')) return
    const theme = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
    applyTheme(theme)
    root.dispatchEvent(new CustomEvent('daynight', {detail: theme}))
    try { localStorage.setItem(KEY, theme) } catch {}
  })
})()
