// The iPhone widget's keys, in Settings: make, replace and revoke. A key is shown once, right after it is made, and stays
// only in this panel until Done or until Settings closes: never in storage, an address or the console.
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...kids.filter(Boolean))
  return node
}
const day = iso => new Date(iso).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'})

export function createWidgetPanel({button, body, signOut}) {
  let keys = null
  let fresh = null // {token, key}
  let problem = ''
  let turn = 0 // a reply that comes back after the panel closed is dropped

  async function call(method, path = '', data) {
    let res
    try {
      res = await fetch(`/api/widget-keys${path}`, {
        method, cache: 'no-store', body: data && JSON.stringify(data),
        headers: {'X-Requested-With': 'daily-matrix', ...(data && {'Content-Type': 'application/json'})},
      })
    } catch {
      return {error: 'Could not reach the server.'}
    }
    if (res.status === 401) signOut()
    const reply = await res.json().catch(() => ({}))
    return res.ok ? reply : {error: reply.error || 'Something went wrong. Try again.'}
  }
  async function load() {
    const mine = turn
    const reply = await call('GET')
    if (mine !== turn) return
    if (reply.keys) keys = reply.keys
    else problem ||= reply.error
    draw()
  }
  async function change(method, path, data) {
    const mine = turn
    for (const control of body.querySelectorAll('button, input')) control.disabled = true
    const reply = await call(method, path, data)
    if (mine !== turn) return
    problem = reply.error ?? ''
    if (reply.token) fresh = reply
    await load()
  }

  const act = (text, onclick, className = 'btn-link') => el('button', {type: 'button', className, textContent: text, onclick})
  function freshKey() {
    const input = el('input', {type: 'text', readOnly: true, value: fresh.token, spellcheck: false, autocomplete: 'off'})
    input.setAttribute('aria-label', 'Widget key')
    const copy = act('Copy', async () => {
      try {
        await navigator.clipboard.writeText(input.value)
        copy.textContent = 'Copied'
      } catch {
        input.focus()
        input.select()
      }
    }, 'btn')
    return el('div', {className: 'fresh', role: 'status'},
      el('p', {textContent: `Key for ${fresh.key.device}. This is the only time it is shown: paste it in Three Screens in Scriptable, under Read-only connections.`}),
      input,
      el('div', {className: 'choices'}, copy, act('Done', () => {
        fresh = null
        draw()
      }, 'btn quiet')))
  }
  // Both stop that iPhone at once, so each asks first.
  const row = key => el('div', {className: 'key'},
    el('div', {}, el('b', {textContent: key.device}), el('p', {textContent: key.expired ? `Expired ${day(key.expiresAt)}` : `Works until ${day(key.expiresAt)}`})),
    act('Replace', () => {
      if (!confirm(`Replace the key for ${key.device}? The old one stops working now.`)) return
      fresh = null
      change('POST', `/${key.id}/replace`)
    }),
    act('Revoke', () => {
      if (!confirm(`Revoke the key for ${key.device}? Its widget stops updating.`)) return
      if (fresh?.key.id === key.id) fresh = null
      change('DELETE', `/${key.id}`)
    }))

  function draw() {
    const parts = [problem && el('p', {className: 'err', role: 'alert', textContent: problem})]
    if (!keys) parts.push(problem ? act('Try again', () => {
      problem = ''
      draw()
      load()
    }, 'btn quiet') : el('p', {textContent: 'Loading…'}))
    else {
      const name = el('input', {type: 'text', maxLength: 40, placeholder: 'My iPhone', autocomplete: 'off', id: 'widget-device'})
      name.setAttribute('aria-label', 'Device name')
      const form = el('form', {}, name, el('button', {className: 'btn', textContent: 'Make a key'}))
      form.addEventListener('submit', event => {
        event.preventDefault()
        change('POST', '', {device: name.value})
      })
      parts.push(fresh && freshKey(), ...keys.map(row), form,
        el('p', {textContent: 'A key lets one iPhone read three open tasks and three habits, nothing else, for 90 days. Changing the password stops it. Signing out does not.'}))
    }
    body.replaceChildren(...parts.filter(Boolean))
  }

  function close() {
    turn++
    keys = null
    fresh = null
    problem = ''
    body.replaceChildren()
    body.hidden = true
    button.setAttribute('aria-expanded', 'false')
  }
  button.addEventListener('click', () => {
    if (!body.hidden) return close()
    body.hidden = false
    button.setAttribute('aria-expanded', 'true')
    draw()
    load()
  })
  return {close}
}
