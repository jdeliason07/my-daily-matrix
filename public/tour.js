// The demo: four welcome slides, then a spotlight tour of the real page.
// It only looks. The app is inert while it runs, and nothing here reads or writes the store.

const SEEN = 'daily-matrix-demo-seen'
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const phone = matchMedia('(max-width: 720px)')

const el = (html) => {
  const box = document.createElement('div')
  box.innerHTML = html.trim() // only the fixed text in this file, never user data
  return box.firstElementChild
}

const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.8 10 17.500 19.500 7"/></svg>'
const LEAF = '<svg viewBox="0 0 24 24"><path d="M5 20C6 13 9 9 15 7M7.500 16.500C5 9 11 4 20 4c0 9-5 14.500-12.500 12.500z"/></svg>'
const week = done => ['Su', 'Mo', 'Tu', 'We', 'Today', 'Fr', 'Sa'].map((d, i) =>
  `<span class="${i < done ? 'on' : i === done ? 'now' : ''}"><i>${i < done ? CHECK : i === done ? LEAF : ''}</i>${d}</span>`).join('')

// Sample content lives in these pictures only.
const SLIDES = [
  {
    title: 'Your day, on one page.',
    body: "Catch what's on your mind, see what matters first, keep your habits, and aim at the life you're building.",
    art: `<div class="mini paper stacked center"><p>Three things to do now</p><small>Sunday morning</small></div>
      <div class="mini"><p class="lead">${LEAF}Morning walk</p><div class="dots7">${week(4)}</div></div>`,
  },
  {
    title: 'Capture everything, then sort by what matters.',
    body: 'Drop thoughts in Ideas. Add tasks with a date and the board sorts them. Schedule is the one to protect.',
    art: `<div class="mini paper line"><p>Confirm the venue permit</p><b>Add</b></div>
      <div class="quads"><div class="g1"><p>Do now</p><i></i><i></i></div><div class="g2"><p>Schedule</p><i></i><i></i><i></i></div><div class="g3"><p>Delegate</p><i></i></div><div class="g4"><p>Drop</p><i></i></div></div>`,
  },
  {
    title: 'Small days, stacked.',
    body: "Tap a circle for every habit you keep and watch the streak grow, beside this week's roles and your ranked priorities.",
    art: `<div class="mini"><p class="lead">${LEAF}4-day streak</p><div class="dots7">${week(4)}</div></div>
      <div class="pair"><div class="mini ranks"><p><i>1</i>Health</p><p><i>2</i>Family</p><p><i>3</i>Craft</p></div><div class="mini"><p>Coach</p><small>2 tasks done, 1 open</small><p>Friend</p><small>1 goal, 3 check-ins</small></div></div>`,
  },
  {
    title: 'Zoom out.',
    body: 'Set goals for this quarter, this year, five years and thirty. Reach one and it moves to Accomplished.',
    art: `<div class="pair three"><div class="mini"><small>2027</small><p>Run a half marathon</p></div><div class="mini"><small>5 years</small><p>Own a home</p></div><div class="mini"><small>30 years</small><p>A full table</p></div></div>
      <div class="pair"><div class="mini vista"><p>Alaska, someday</p></div><div class="mini paper center"><p>Do the important things first.</p><small>Mission</small></div></div>`,
  },
]

const STEPS = [
  {at: ['#stats'], title: 'Your day at a glance', text: 'Do now counts what is urgent and important. The chart shows how much of your finished work came from Schedule each week. The dashed line is the 65% goal.'},
  {at: ['[data-fold="ideas"]'], title: 'Ideas', text: 'A notepad for loose thoughts. Type one and tap Add. Ideas stay here until you delete them; they never become tasks on their own.'},
  {at: ['#add'], title: 'Add a task', text: 'Type what needs doing, pick a due date if it has one, and tap Add. The board decides where it goes.'},
  {at: ['.q[data-q="2"]'], open: ['schedule'], title: 'Schedule is the one to protect', text: 'Important work that is not urgent yet. Anything overdue or due within 2 days is urgent, so tasks move from Schedule into Do now on their own.'},
  {at: ['.task', '#matrix .frame'], open: ['schedule'], first: true, title: 'Every task has the same controls',
    text: 'Tap the circle when it is done, a tag to link it, ⇅ if it is not important, and ✕ to remove it. The date turns sand-colored when it is urgent.',
    empty: 'Your tasks will appear in these four groups. Each one gets a circle to finish it, tags to link it, ⇅ to change its importance and ✕ to remove it. Add one to begin.'},
  {at: ['[data-fold="habits"]'], open: ['habits'], title: 'Daily habits', text: 'Tap a circle for each day you keep a habit. A streak counts days in a row. Start with Edit habits, one per line.'},
  {at: ['.pr-grid'], title: 'Priorities and roles', text: "Rank what matters most, then list the hats you wear. → Matrix turns a role's to-do into a task. The counts restart every Sunday."},
  {at: ['[data-fold="quarterly"]', '[data-fold="goals"]'], union: true, title: 'Goals, near and far', text: "Group this quarter's goals into sections, then set 2027, 5-year and 30-year goals for each part of life. Tap a goal's circle when you reach it."},
  {at: ['[data-fold="mission"]', '[data-fold="accomplished"]'], union: true, title: 'Mission and Accomplished', text: 'Write down why any of this matters. Goals you reach land in Accomplished with the date, and Reopen puts one back.'},
  {at: ['[data-fold="vision"]', '[data-fold="bucket"]'], union: true, title: 'Vision board and bucket list', text: 'Add photos or quotes for the life you are building, and list what you want to do someday.'},
]

export function createDemo({expandFold, foldState, applyFolds, hasTasks, writeIdea}) {
  const app = document.getElementById('app')
  let root = null // whatever the demo is showing now
  let stop = () => {}
  let opener = null
  const live = el('<div class="sr" aria-live="polite"></div>')
  document.body.append(live)

  const seen = () => { try { return localStorage.getItem(SEEN) === '1' } catch { return false } }
  const remember = () => { try { localStorage.setItem(SEEN, '1') } catch {} }

  function mount(node) {
    stop()
    root?.remove()
    root = node
    app.inert = true
    document.body.append(node)
  }

  function close() {
    stop()
    stop = () => {}
    root?.remove()
    root = null
    app.inert = false
    live.textContent = ''
    remember()
    opener?.focus({preventScroll: true})
  }

  // Keep Tab inside the dialog and handle arrows and Escape.
  function keys(node, {next, back}) {
    const onKey = event => {
      if (event.key === 'Escape') close()
      else if (event.key === 'ArrowRight') next()
      else if (event.key === 'ArrowLeft') back()
      else if (event.key === 'Tab') {
        const stops = [...node.querySelectorAll('button:not(:disabled):not([hidden])')]
        const i = stops.indexOf(document.activeElement)
        stops[(i + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus()
      } else return
      event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }

  /* ---- slides ---- */
  function openSlides() {
    const node = el(`<div class="slides" role="dialog" aria-modal="true" aria-label="Welcome to Daily Matrix">
      <button type="button" class="pill skip">Skip</button>
      <div class="track" tabindex="-1">${SLIDES.map((s, i) => `<section class="slide" aria-label="${i + 1} of ${SLIDES.length}"><div class="art" aria-hidden="true">${s.art}</div><h2>${s.title}</h2><p>${s.body}</p></section>`).join('')}</div>
      <div class="controls"><div class="pips">${SLIDES.map((s, i) => `<button type="button" aria-label="Slide ${i + 1}"></button>`).join('')}</div>
        <div class="row"><button type="button" class="pill back">Back</button><button type="button" class="btn next">Next</button></div></div>
    </div>`)
    mount(node)
    const $ = s => node.querySelector(s)
    const track = $('.track')
    const pips = [...node.querySelectorAll('.pips button')]
    const last = SLIDES.length - 1
    let at = -1
    const settle = i => {
      if (i === at) return
      at = i
      pips.forEach((pip, n) => pip.setAttribute('aria-current', String(n === i)))
      ;[...track.children].forEach((slide, n) => { slide.ariaHidden = String(n !== i) })
      $('.next').textContent = i === last ? 'Show me around' : 'Next'
      $('.back').disabled = i === 0
      $('.skip').textContent = i === last ? 'Skip, let me in' : 'Skip'
      live.textContent = `${SLIDES[i].title} ${SLIDES[i].body}`
    }
    let aim = 0
    const go = i => {
      aim = Math.max(0, Math.min(last, i))
      settle(aim)
      track.scrollTo({left: aim * track.clientWidth, behavior: calm.matches ? 'instant' : 'smooth'})
    }
    let still
    track.addEventListener('scroll', () => { // a swipe moved the track
      clearTimeout(still)
      still = setTimeout(() => {
        if (!track.isConnected) return // the slides closed while it was still gliding
        aim = Math.round(track.scrollLeft / track.clientWidth)
        settle(aim)
      }, 90)
    }, {passive: true})
    const next = () => (aim === last ? openTour() : go(aim + 1))
    const refit = () => { track.scrollLeft = aim * track.clientWidth }
    $('.next').onclick = next
    $('.back').onclick = () => go(aim - 1)
    $('.skip').onclick = close
    pips.forEach((pip, i) => { pip.onclick = () => go(i) })
    addEventListener('resize', refit)
    const unkey = keys(node, {next: () => aim < last && go(aim + 1), back: () => go(aim - 1)})
    stop = () => {
      unkey()
      removeEventListener('resize', refit)
      clearTimeout(still)
    }
    settle(0)
    $('.next').focus()
  }

  /* ---- spotlight ---- */
  function openTour() {
    remember()
    const folds = {...foldState}
    const node = el(`<div class="tour"><div class="veil"></div><div class="ring"></div>
      <div class="tip" role="dialog" aria-modal="true" aria-labelledby="tip-title" aria-describedby="tip-text">
        <p class="count"></p><h3 id="tip-title"></h3><p id="tip-text"></p>
        <div class="row"><button type="button" class="pill skip">Skip tour</button><button type="button" class="pill back">Back</button><button type="button" class="btn next">Next</button></div>
      </div></div>`)
    mount(node)
    const $ = s => node.querySelector(s)
    const [veil, ring, tip] = ['.veil', '.ring', '.tip'].map($)
    let at = 0
    let hole = null // where the light is, in page coordinates, so scrolling never makes it lag
    let raf = 0
    let before = 0

    const shown = node => node && node.getClientRects().length > 0
    function targets(step) {
      const found = step.at.map(s => [...document.querySelectorAll(s)].find(shown)).filter(Boolean)
      return step.union ? found : found.slice(0, 1)
    }
    function box(step) {
      const rects = targets(step).map(n => n.getBoundingClientRect())
      const pad = phone.matches ? 6 : 12
      const left = Math.max(5, Math.min(...rects.map(r => r.left)) - pad)
      const right = Math.min(innerWidth - 5, Math.max(...rects.map(r => r.right)) + pad)
      const top = Math.min(...rects.map(r => r.top)) - pad
      return {x: left, y: top + scrollY, w: right - left, h: Math.max(...rects.map(r => r.bottom)) + pad - top}
    }

    function place(rect) {
      const {offsetWidth: w, offsetHeight: tall} = tip
      if (phone.matches) {
        tip.style.transform = `translate(${(innerWidth - w) / 2}px, ${innerHeight - tall - 12}px)`
        return
      }
      const top = rect.y - scrollY
      const under = top + rect.h + 16
      const y = under + tall < innerHeight - 12 ? under : top - tall - 16 > 12 ? top - tall - 16 : innerHeight - tall - 22
      const x = Math.max(16, Math.min(innerWidth - w - 16, rect.x + rect.w / 2 - w / 2))
      tip.style.transform = `translate(${x}px, ${Math.max(12, y)}px)`
    }

    function frame(time) {
      raf = requestAnimationFrame(frame)
      const goal = box(STEPS[at])
      const ease = calm.matches || !hole ? 1 : 1 - Math.exp(-Math.min(0.05, (time - before) / 1000) * 11)
      before = time
      hole ??= {...goal}
      for (const k of 'xywh') hole[k] += (goal[k] - hole[k]) * ease
      const {x, w, h} = hole
      const y = hole.y - scrollY
      const r = Math.min(30, w / 2, h / 2)
      // Outer rectangle, then a rounded one; "evenodd" leaves the second clear.
      veil.style.clipPath = `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z")`
      Object.assign(ring.style, {transform: `translate(${x}px, ${y}px)`, width: `${w}px`, height: `${h}px`})
      place(goal)
    }

    function show(i) {
      at = i
      const step = STEPS[i]
      for (const key of step.open ?? []) expandFold(key)
      for (const n of targets(step)) n.closest('.reveal')?.classList.add('in')
      $('.count').textContent = `${i + 1} of ${STEPS.length}`
      $('#tip-title').textContent = step.title
      $('#tip-text').textContent = step.empty && !hasTasks() ? step.empty : step.text
      $('.back').disabled = i === 0
      $('.next').textContent = i === STEPS.length - 1 ? 'Finish' : 'Next'
      live.textContent = `Step ${i + 1} of ${STEPS.length}: ${step.title}`
      const goal = box(step)
      const room = innerHeight - tip.offsetHeight - 48
      const top = goal.h < room ? goal.y - (room - goal.h) / 2 - 12 : goal.y - 20
      scrollTo({top, behavior: calm.matches ? 'instant' : 'smooth'})
      ring.classList.remove('pulse')
      void ring.offsetWidth // restart the one pulse
      ring.classList.add('pulse')
      $('.next').focus({preventScroll: true})
    }

    const next = () => (at === STEPS.length - 1 ? finish() : show(at + 1))
    const back = () => at > 0 && show(at - 1)
    $('.next').onclick = next
    $('.back').onclick = back
    $('.skip').onclick = close
    const unkey = keys(node, {next, back})
    stop = () => {
      cancelAnimationFrame(raf)
      unkey()
      for (const key of Object.keys(foldState)) delete foldState[key]
      Object.assign(foldState, folds)
      applyFolds()
    }
    show(0)
    tip.style.transition = 'none' // appear in place; glide only between steps
    raf = requestAnimationFrame(time => {
      frame(time)
      void tip.offsetWidth
      tip.style.transition = ''
    })
  }

  function finish() {
    const node = el(`<div class="tour done"><div class="veil"></div><div class="tip" role="dialog" aria-modal="true" aria-labelledby="done-title">
      <h3 id="done-title">You're in. Capture one thing.</h3><p>It can be small. You can replay this from the ? button.</p>
      <div class="row"><button type="button" class="pill skip">Close</button><button type="button" class="btn next">Write an idea</button></div></div></div>`)
    mount(node)
    scrollTo({top: 0, behavior: calm.matches ? 'instant' : 'smooth'})
    live.textContent = "You're in. Capture one thing."
    node.querySelector('.skip').onclick = close
    node.querySelector('.next').onclick = () => {
      close()
      writeIdea()
    }
    stop = keys(node, {next() {}, back() {}})
    node.querySelector('.next').focus({preventScroll: true})
  }

  function open(from = null) {
    opener = from // focus goes back here; Safari does not focus a tapped button by itself
    openSlides()
  }

  return {open, active: () => !!root, firstRun: () => { if (!seen()) open() }}
}
