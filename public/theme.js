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
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0B1F14' : '#E9F0E4')
    document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute('content', theme === 'dark' ? 'black-translucent' : 'default')
    for (const btn of document.querySelectorAll('[data-theme-set]')) {
      const on = btn.getAttribute('data-theme-set') === theme
      btn.classList.toggle('on', on)
      btn.setAttribute('aria-pressed', String(on))
    }
  }
  applyTheme(readTheme())
  document.addEventListener('DOMContentLoaded', () => applyTheme(readTheme()))
  document.addEventListener('click', event => {
    const btn = event.target.closest('[data-theme-set]')
    if (!btn) return
    const theme = btn.getAttribute('data-theme-set') === 'light' ? 'light' : 'dark'
    applyTheme(theme)
    try { localStorage.setItem(KEY, theme) } catch {}
  })
})()
