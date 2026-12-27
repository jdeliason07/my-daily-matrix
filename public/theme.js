(() => {
  const KEY = 'daily-matrix-theme'
  const root = document.documentElement
  function readTheme() {
    try {
      const stored = localStorage.getItem(KEY)
      if (stored === 'dark' || stored === 'light') return stored
    } catch {}
    return 'light'   // Light is the default; the OS preference is not used
  }
  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light'
    root.setAttribute('data-theme', next)
    root.style.colorScheme = next
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', next === 'dark' ? '#0A0D0E' : '#F7F7F6')
    const status = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
    if (status) status.setAttribute('content', next === 'dark' ? 'black-translucent' : 'default')
    for (const btn of document.querySelectorAll('[data-theme-set]')) {
      const on = btn.getAttribute('data-theme-set') === next
      btn.classList.toggle('on', on)
      btn.setAttribute('aria-pressed', String(on))
    }
    try { localStorage.setItem(KEY, next) } catch {}
  }
  applyTheme(readTheme())
  function wire() {
    applyTheme(readTheme())
    document.addEventListener('click', event => {
      const btn = event.target.closest('[data-theme-set]')
      if (!btn) return
      applyTheme(btn.getAttribute('data-theme-set'))
    })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire)
  else wire()
})()
