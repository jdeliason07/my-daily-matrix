// How things move. Everything rests folded small; touch it and it springs open. All of it stays still
// for people who ask their device for less motion.
export const calm = matchMedia('(prefers-reduced-motion: reduce)')
export const BOUNCE = 'linear(0,.059,.209,.409,.623,.823,.991,1.115,1.193,1.229,1.23,1.205,1.163,1.113,1.064,1.021,.987,.963,.949,.945,.949,.957,.968,.979,.99,.999,1.006,1.011,1.013,1.013,1.011,1.009,1.006,1.004,1)'
export const SOFT = 'linear(0,.044,.15,.289,.437,.579,.705,.811,.895,.958,1.003,1.031,1.047,1.054,1.054,1.049,1.042,1.034,1.026,1.019,1.013,1.008,1.004,1.001,1)'

export const buzz = pattern => { if (!calm.matches && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(pattern) }
export function move(el, frames, options = {}) {
  if (!el || calm.matches) return null
  return el.animate(frames, {duration: 650, easing: BOUNCE, fill: 'backwards', ...options})
}
export const middle = el => {
  const r = el.getBoundingClientRect()
  return [r.left + r.width / 2, r.top + r.height / 2]
}

/* ---------- things that keep their place ---------- */

// Remember where everything marked data-flip is, let the page change, then spring each one from its old place.
export function keepPlaces(root, change) {
  if (calm.matches) return change()
  const was = new Map()
  for (const el of root.querySelectorAll('[data-flip]')) {
    const r = el.getBoundingClientRect()
    if (r.width) was.set(el.dataset.flip, r)
  }
  change()
  let fresh = 0
  for (const el of root.querySelectorAll('[data-flip]')) {
    const now = el.getBoundingClientRect()
    if (!now.width) continue
    const old = was.get(el.dataset.flip)
    if (!old) {
      if (was.size) move(el, [{transform: 'scale(.2)', opacity: 0}, {transform: 'none', opacity: 1}], {delay: Math.min(fresh++, 8) * 40})
      continue
    }
    const [x, y] = [old.left - now.left, old.top - now.top]
    if (Math.abs(x) + Math.abs(y) > 3) move(el, [{transform: `translate(${x}px,${y}px)`, zIndex: 5}, {transform: 'none', zIndex: 5}], {easing: SOFT, duration: 700})
  }
}

// Children arrive one after another.
export function arrive(nodes, {from = 'translateY(46px) scale(.9)', step = 45, delay = 0} = {}) {
  ;[...nodes].slice(0, 24).forEach((el, i) => move(el, [{transform: from, opacity: 0}, {transform: 'none', opacity: 1}], {delay: delay + i * step, duration: 800}))
}

/* ---------- numbers that roll ---------- */

export function roll(el, value) {
  const next = String(value)
  if (el.dataset.now === next) return
  const up = Number(next) > Number(el.dataset.now)
  const first = el.dataset.now === undefined
  el.dataset.now = next
  const digit = document.createElement('span')
  digit.textContent = next
  el.replaceChildren(digit)
  if (!first) move(digit, [{transform: `translateY(${up ? 90 : -90}%) scale(.6)`, opacity: 0}, {transform: 'none', opacity: 1}])
}

/* ---------- lettering that stretches toward you ---------- */

export function stretchy(el) {
  let letters = []
  let base = 100
  let pointer = null
  let raf = 0
  let lift = 0 // extra width on arrival, settling to none
  const set = (letter, width) => {
    letter.width = width
    letter.el.style.fontStretch = `${width.toFixed(1)}%`
    letter.el.style.fontWeight = String(Math.round(780 + (width - base) * 1.6))
  }
  // The widest setting at which the whole word still fits its line.
  function fit() {
    if (!letters.length) return
    const room = el.clientWidth
    let [low, high] = [50, 150]
    for (let i = 0; i < 7; i++) {
      base = (low + high) / 2
      for (const l of letters) set(l, base)
      if (letters.reduce((sum, l) => sum + l.el.offsetWidth, 0) > room - 2) high = base
      else low = base
    }
    base = low
    for (const l of letters) set(l, base)
  }
  function frame() {
    raf = 0
    const places = letters.map(l => middle(l.el))
    const pull = letters.map((l, i) => (pointer ? 74 * Math.exp(-(((pointer[0] - places[i][0]) / 62) ** 2) - ((pointer[1] - places[i][1]) / 110) ** 2) : 0)
      + lift * Math.sin(performance.now() / 90 - i * 0.7))
    const mean = pull.reduce((a, b) => a + b, 0) / letters.length
    let moving = lift > 0.4
    lift *= 0.965
    letters.forEach((l, i) => {
      const want = Math.max(50, Math.min(150, base + pull[i] - mean))
      const now = l.width + (want - l.width) * 0.2
      if (Math.abs(want - now) > 0.25) moving = true
      set(l, now)
    })
    if (moving) raf = requestAnimationFrame(frame)
    else if (!pointer) for (const l of letters) set(l, base)
  }
  const wake = () => { if (!raf && !calm.matches) raf = requestAnimationFrame(frame) }
  addEventListener('pointermove', event => {
    const r = el.getBoundingClientRect()
    const near = event.clientY > r.top - 130 && event.clientY < r.bottom + 130
    if (near) pointer = [event.clientX, event.clientY]
    else if (pointer) pointer = null
    else return
    wake()
  }, {passive: true})
  const leave = () => {
    pointer = null
    wake()
  }
  addEventListener('pointerup', event => { if (event.pointerType !== 'mouse') leave() })
  document.documentElement.addEventListener('pointerleave', leave)
  new ResizeObserver(() => fit()).observe(el)
  document.fonts?.addEventListener('loadingdone', fit) // the real letters arrive a moment after the page
  return {
    write(word) {
      if (el.getAttribute('aria-label') === word) return
      el.setAttribute('aria-label', word)
      letters = [...word].map(char => {
        const span = document.createElement('span')
        span.textContent = char
        span.ariaHidden = 'true'
        return {el: span, width: 100}
      })
      el.replaceChildren(...letters.map(l => l.el))
      fit()
      this.enter()
    },
    enter(delay = 0) {
      letters.forEach((l, i) => move(l.el, [{transform: 'translateY(110%) scaleY(2.2)', opacity: 0}, {transform: 'none', opacity: 1}], {delay: delay + i * 40, duration: 900}))
    },
    wave() {
      lift = 34
      wake()
    },
  }
}

/* ---------- leaves, seeds and light ---------- */

const LEAFY = ['#B8E65C', '#FFC83D', '#7CC96A', '#FFF3C4', '#A8DCF0']
export function createSparks(canvas) {
  const ctx = canvas.getContext('2d')
  let bits = []
  let raf = 0
  let last = 0
  const size = () => {
    const k = Math.min(devicePixelRatio || 1, 2)
    canvas.width = innerWidth * k
    canvas.height = innerHeight * k
    ctx.setTransform(k, 0, 0, k, 0, 0)
  }
  size()
  addEventListener('resize', size)
  function frame(now) {
    const dt = Math.min(0.04, (now - last) / 1000 || 0.016)
    last = now
    ctx.clearRect(0, 0, innerWidth, innerHeight)
    bits = bits.filter(b => {
      b.age += dt
      if (b.to) { // a mote of light on its way somewhere
        const t = Math.min(1, b.age / b.life)
        const e = t * t * (3 - 2 * t)
        const x = b.x + (b.to[0] - b.x) * e + Math.sin(t * Math.PI) * b.bend
        const y = b.y + (b.to[1] - b.y) * e - Math.sin(t * Math.PI) * b.rise
        ctx.globalAlpha = 1
        ctx.fillStyle = b.color
        ctx.beginPath()
        ctx.arc(x, y, b.size * (1.2 - t * 0.6), 0, 7)
        ctx.fill()
        if (t < 1) return true
        b.land?.()
        return false
      }
      b.vy += 620 * dt
      b.vx *= 1 - 1.4 * dt
      b.vy *= 1 - 0.9 * dt
      b.x += (b.vx + Math.sin(b.age * 7 + b.turn) * 46) * dt
      b.y += b.vy * dt
      b.angle += b.spin * dt
      ctx.save()
      ctx.globalAlpha = Math.max(0, Math.min(1, (b.life - b.age) * 2.5))
      ctx.translate(b.x, b.y)
      ctx.rotate(b.angle)
      ctx.scale(1, Math.cos(b.age * b.flutter) * 0.75 + 0.25)
      ctx.fillStyle = b.color
      ctx.beginPath()
      if (b.leaf) {
        ctx.moveTo(-b.size, 0)
        ctx.quadraticCurveTo(0, -b.size * 0.95, b.size, 0)
        ctx.quadraticCurveTo(0, b.size * 0.95, -b.size, 0)
      } else ctx.arc(0, 0, b.size * 0.5, 0, 7)
      ctx.fill()
      ctx.restore()
      return b.age < b.life && b.y < innerHeight + 40
    })
    if (bits.length) raf = requestAnimationFrame(frame)
    else {
      raf = 0
      ctx.clearRect(0, 0, innerWidth, innerHeight)
    }
  }
  const go = () => {
    if (raf) return
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }
  return {
    burst([x, y], {count = 22, power = 420, colors = LEAFY} = {}) {
      if (calm.matches) return
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2
        const speed = power * (0.35 + Math.random() * 0.75)
        bits.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - power * 0.55, age: 0, life: 1.1 + Math.random() * 0.9, size: 6 + Math.random() * 9,
          color: colors[i % colors.length], leaf: i % 3 !== 0, angle: angle, spin: Math.random() * 12 - 6, turn: Math.random() * 6, flutter: 4 + Math.random() * 7,
        })
      }
      go()
    },
    // Light leaves one place and lands in another.
    fly([x, y], to, land, count = 7) {
      if (calm.matches) return land?.()
      for (let i = 0; i < count; i++) {
        bits.push({x, y, to, age: -i * 0.045, life: 0.75, size: 9 - i * 0.8, color: LEAFY[i % 2 ? 0 : 1], bend: (Math.random() - 0.5) * 160, rise: 90 + Math.random() * 90, land: i ? null : land})
      }
      go()
    },
  }
}

/* ---------- the ripple a press leaves, on anything you can press ---------- */

export function pressable() {
  document.addEventListener('pointerdown', event => {
    const el = event.target.closest('button, .press, summary, a.btn')
    if (!el || el.disabled || calm.matches || el.closest('.playing, .guiding')) return
    const r = el.getBoundingClientRect()
    if (!r.width || r.width > 700) return
    const [x, y] = [(event.clientX - r.left) / r.width - 0.5, (event.clientY - r.top) / r.height - 0.5]
    el.animate([{scale: '1 1', rotate: '0deg'}, {scale: '.9 .86', rotate: `${(x * y * 14).toFixed(1)}deg`}], {duration: 90, easing: 'ease-out', fill: 'forwards', id: 'press'})
    const up = () => {
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      for (const a of el.getAnimations()) if (a.id === 'press') a.cancel()
      if (el.isConnected) el.animate([{scale: '.9 .86', rotate: `${(x * y * 14).toFixed(1)}deg`}, {scale: '1 1', rotate: '0deg'}], {duration: 620, easing: BOUNCE})
    }
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  })
}
