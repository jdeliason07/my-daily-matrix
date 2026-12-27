import {jsonEq, mergeStores} from '/merge.js'
import {createDemo} from '/tour.js'
import {createPlanner} from '/plan.js'
import {currentPlan} from '/plan-logic.js'
import {applyWeek, plannedWeeks, weekRecord, whenLabel} from '/week.js'
import {
  AREAS, AREA_CYCLE, HZ, Q2_TARGET, addDays, allGoals, areaName, denverISODate, denverParts, dueLabel, fillStore, formatShort,
  goalsOf, isVisionImageUrl, isoDay, linkCounts, linkText, msUntilNextDenverDay, openCounts, parseDay, q2Label,
  quadrant, quarterlyGoalCount, quarterlyHeading, sameText, streak, todayDenver, trendWeeks, uniqueSlug, urgent, visible, weekDays, weekShare, weekStart,
} from '/logic.js'

const $ = id => document.getElementById(id)
const clone = v => structuredClone(v)

let config = {pollMs: 15_000}
let store = null // what is on screen
let ancestor = null // the saved version `store` was based on
let sha = ''

/* ---------- DOM helpers ---------- */

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (key === 'class') el.className = value
    else if (key in el && typeof value !== 'string') el[key] = value
    else el.setAttribute(key, value === true ? '' : value)
  }
  el.append(...children.flat(Infinity).filter(c => c != null && c !== false))
  return el
}

const button = (cls, label, onclick, props = {}) => h('button', {type: 'button', class: cls, onclick, ...props}, label)
const iconButton = (glyph, label, onclick, props = {}) =>
  button('icon', glyph, onclick, {title: label, 'aria-label': label, ...props})

function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = `<path d="${path}"/>` // constants below, never user text
  return svg
}
const CHECK = 'M5 12.8 10 17.500 19.500 7'
const LEAF = 'M5 20C6 13 9 9 15 7M7.500 16.500C5 9 11 4 20 4c0 9-5 14.500-12.500 12.500z'

// The circle someone just checked, so its redraw can animate the fill once.
let justChecked = ''

// Replace a section's contents, keeping half-typed text and keyboard focus (matched by data-k).
function paint(root, ...nodes) {
  const typed = new Map()
  for (const el of root.querySelectorAll('input[type=text][data-k]')) if (el.value) typed.set(el.dataset.k, el.value)
  const focused = root.contains(document.activeElement) ? document.activeElement.dataset.k : null
  root.replaceChildren(...nodes.flat(Infinity).filter(Boolean))
  for (const el of root.querySelectorAll('input[type=text][data-k]')) if (typed.has(el.dataset.k)) el.value = typed.get(el.dataset.k)
  if (focused) [...root.querySelectorAll('[data-k]')].find(el => el.dataset.k === focused)?.focus({preventScroll: true})
  if (justChecked) [...root.querySelectorAll('[data-k]')].find(el => el.dataset.k === justChecked)?.classList.add('pop')
}

// Cmd/Ctrl+Enter submits and Escape cancels, in every multi-line editor.
function editorKeys(el, save, cancel) {
  el.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      save()
    } else if (event.key === 'Escape' && cancel) {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
  })
}

const now = () => new Date()
const today = () => todayDenver()
const todayISO = () => denverISODate()
const longDate = iso => (iso ? parseDay(iso).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'}) : '')
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function uniqueListId(prefix, items) {
  const taken = new Set(items.map(i => i.id))
  let id
  do id = `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  while (taken.has(id))
  return id
}

const parseLines = text => text.split('\n').map(l => l.replace(/^\s*(?:[-•*]\s*|\d+[.)]\s+)*/, '').trim()).filter(Boolean)
const uniqueLines = text => {
  const seen = new Set()
  return parseLines(text).filter(l => !seen.has(l.toLowerCase()) && seen.add(l.toLowerCase()))
}
const byId = (list, id) => list.find(item => item.id === id)
const removeById = (list, id) => {
  const i = list.findIndex(item => item.id === id)
  if (i >= 0) list.splice(i, 1)
}

/* ---------- screens ---------- */

function show(screen) {
  for (const id of ['boot', 'setup', 'gate', 'app']) $(id).hidden = id !== screen
}

function showGate() {
  closeLightbox()
  planner.suspend()
  show('gate')
  $('login').hidden = !config.password
  $('gh-link').hidden = !config.github
  if (!config.password && !config.github) $('gate-err').textContent = 'Sign-in is not configured on this server.'
}

let statusTimer
function setStatus(text, clearAfter = 0) {
  clearTimeout(statusTimer)
  $('status').textContent = text
  if (clearAfter) statusTimer = setTimeout(() => { $('status').textContent = '' }, clearAfter)
}

/* ---------- saving ---------- */

const OFFLINE = 'Could not save. Check your connection and try again.'
const HEADERS = {'Content-Type': 'application/json', 'X-Requested-With': 'daily-matrix'}
let dirty = false
let saving = false
let revision = 0
let saveTimer
let waiters = []

function normalize(raw) {
  if (!raw.habitlog || typeof raw.habitlog !== 'object') raw.habitlog = {}
  for (const key of ['tasks', 'completedTasks', 'achieved', 'habits', 'roles', 'priorities']) {
    if (!Array.isArray(raw[key])) raw[key] = []
  }
  return fillStore(raw)
}

function adopt(next, nextSha) {
  store = normalize(next)
  ancestor = clone(store)
  sha = nextSha
}

const withoutStamp = s => ({...s, updatedAt: ''})
const sameStore = (a, b) => jsonEq(withoutStamp(a), withoutStamp(b))

// Resolves true once the edit is saved, false if it could not be.
function queueSave(immediate = false) {
  dirty = true
  revision++
  setStatus('Saving…')
  clearTimeout(saveTimer)
  return new Promise(resolve => {
    waiters.push({revision, resolve})
    if (immediate) runSave()
    else saveTimer = setTimeout(runSave, 350)
  })
}

async function runSave() {
  if (saving) return // the running loop picks up anything still dirty
  saving = true
  clearTimeout(saveTimer)
  let outcome = 'ok'
  let retries = 0
  let latest = revision
  for (let spin = 0; dirty && spin < 6; spin++) {
    if (revision !== latest) { // someone is still editing; the limit is for merges that never settle
      latest = revision
      spin = 0
    }
    outcome = await attemptSave()
    if (outcome === 'stop' || outcome === 'reloaded') break
    if (outcome === 'retry') {
      if (retries++ === 3) break
      await new Promise(resolve => setTimeout(resolve, 800))
    }
  }
  saving = false
  settle(Infinity, outcome === 'ok' && !dirty)
}

// Answer everyone whose edit was part of this revision or an earlier one.
function settle(upTo, saved) {
  const ready = waiters.filter(w => w.revision <= upTo)
  waiters = waiters.filter(w => w.revision > upTo)
  for (const {resolve} of ready) resolve(saved)
}

async function attemptSave() {
  const sent = clone(store)
  const base = ancestor
  const sentRevision = revision
  let res
  let body
  try {
    res = await fetch('/api/store', {method: 'PUT', headers: HEADERS, body: JSON.stringify({store: sent, baseSha: sha})})
    body = await res.json().catch(() => ({}))
  } catch {
    setStatus(OFFLINE)
    return 'retry'
  }

  if (res.status === 401) {
    showGate()
    return 'stop'
  }
  if (res.status === 409 && body.store && body.sha) {
    return combine(base, body, 'Someone else updated this. Reloaded the latest version.')
  }
  if (!res.ok || !body.store) {
    setStatus(body.error || OFFLINE)
    return res.status >= 500 ? 'retry' : 'stop'
  }
  settle(sentRevision, true) // these edits are safe, even if newer ones are still on their way
  if (revision !== sentRevision) {
    return combine(sent, body, 'Could not combine the latest edits. Reloaded the saved version.')
  }
  adopt(body.store, body.sha)
  dirty = false
  setStatus('Saved', 2000)
  if (!sameStore(store, sent)) renderSafe() // the save picked up edits made elsewhere
  return 'ok'
}

// Replay the edits on screen on top of the server's copy, or fall back to that copy.
function combine(base, body, message) {
  const mine = store
  adopt(body.store, body.sha)
  const merged = mergeStores(base, mine, store)
  if (merged.conflicts.length) {
    dirty = false
    setStatus(message)
    renderSafe()
    return 'reloaded'
  }
  store = normalize(merged.store)
  renderSafe()
  return 'again'
}

// Show an addition at once; if it cannot be saved, take it back and return the text to its form.
async function optimistic(add, undo) {
  add()
  renderSafe()
  if (await queueSave(true)) return true
  if (!dirty) return false // a conflict reloaded the saved copy, so there is nothing to take back
  undo()
  if (sameStore(store, ancestor)) dirty = false
  else queueSave()
  renderSafe()
  return false
}

function change(edit) {
  edit()
  renderSafe()
  justChecked = ''
  queueSave()
}

/* ---------- folds ---------- */

const mobile = matchMedia('(max-width: 720px)')
const foldState = {}

function applyFolds() {
  for (const el of document.querySelectorAll('[data-fold]')) {
    const open = !mobile.matches || !!foldState[el.dataset.fold]
    el.classList.toggle('open', open)
    const btn = el.querySelector('.fold-btn')
    btn.setAttribute('aria-expanded', String(open))
    btn.tabIndex = mobile.matches ? 0 : -1
  }
}

function expandFold(key) {
  foldState[key] = true
  applyFolds()
}

function setMeta(key, text) {
  document.querySelector(`[data-fold="${key}"] .fold-meta`).textContent = text || 'None'
}

/* ---------- shared pieces ---------- */

const OPEN_EDITOR = '.editor, .item-editor'

// `fields` are {label, value, rows, input}; onSave gets their values and returns false to stay open.
function editor({cls = 'editor', fields, hint = '', onSave, onCancel}) {
  const inputs = fields.map(f => {
    const el = f.input ? h('input', {type: 'text'}) : h('textarea', {rows: String(f.rows ?? 5)})
    el.value = f.value ?? ''
    el.setAttribute('aria-label', f.label)
    if (f.placeholder) el.placeholder = f.placeholder
    return el
  })
  const save = () => {
    if (onSave(...inputs.map(i => i.value)) === false) inputs[0].focus()
  }
  const el = h('div', {class: cls},
    inputs.map((input, i) => (fields[i].caption
      ? h('div', {class: 'hz-edit'}, h('label', {}, fields[i].caption), input)
      : input)),
    h('div', {class: 'row'}, h('span', {class: 'hint'}, hint), button('btn ghost', 'Cancel', onCancel), button('btn', 'Save', save)))
  editorKeys(el, save, onCancel)
  for (const input of inputs) {
    if (input.tagName === 'INPUT') {
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
          e.preventDefault()
          save()
        }
      })
    }
  }
  return el
}

// Swap a node for an editor and put the cursor in it.
function openEditor(place, options) {
  const el = editor(options)
  place(el)
  el.querySelector('textarea, input').focus()
}

const cycle = (values, current) => values[(values.indexOf(current) + 1) % values.length]

const TAGS = {
  role: {
    unset: 'No role', values: () => [...store.roles.map(r => r.id), ''],
    name: v => byId(store.roles, v)?.name,
  },
  area: {unset: 'No area', values: () => [...AREAS.map(a => a.key), ''], name: v => AREAS.find(a => a.key === v)?.name},
  priority: {unset: 'No priority', values: () => [...store.priorities, ''], name: v => v},
}

// `find` looks the item up at tap time, because a save can replace the store underneath the page.
function tagChips(kinds, item, key, find) {
  return h('div', {class: 'tags'}, kinds.map(kind => {
    const {unset, values, name} = TAGS[kind]
    const label = name(item[kind] ?? '')
    return button(`tag${label ? '' : ' unset'}`, label || unset, () => {
      if (values().length < 2) return // nothing to link to yet
      change(() => {
        const target = find()
        if (target) target[kind] = cycle(values(), target[kind] ?? '')
      })
    }, {title: `Change ${kind}`, 'data-k': `${key}:${kind}`})
  }))
}

function linksLine(match) {
  const {text, cold} = linkText(linkCounts(store, match, today()))
  return h('div', {class: `links${cold ? ' cold' : ''}`}, text.split(/(\d+)/).map((s, i) => (i % 2 ? h('b', {}, s) : s)))
}

/* ---------- header ---------- */

function greet() {
  const {hour} = denverParts(now())
  const part = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'
  const day = today()
  $('today').textContent = `${day.toLocaleDateString('en-US', {weekday: 'long'})} ${part}, ${day.toLocaleDateString('en-US', {month: 'long', day: 'numeric'})}`
}

function renderHeader() {
  const day = today()
  greet()
  const {doNow, open} = openCounts(store.tasks, day)
  $('s-now').textContent = doNow
  $('s-open').textContent = open

  const svg = (tag, attrs, text) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    if (text) el.textContent = text
    return el
  }
  const base = 33
  const height = 32
  const weeks = trendWeeks(day)
  const bars = weeks.map((week, i) => {
    const stat = weekShare(store, week)
    const tall = stat.pct == null ? 0 : Math.max(2, stat.pct * height)
    const bar = svg('rect', {
      x: (i * (132 - 16) / 5).toFixed(1), y: (base - tall).toFixed(1), width: 16, height: tall.toFixed(1), rx: 4,
      style: `stroke:none;fill:var(${i === 5 ? '--chart-now' : '--chart'})`,
    })
    const when = `Week of ${formatShort(parseDay(week))}: `
    bar.append(svg('title', {}, when + (stat.n
      ? `${Math.round(stat.pct * 100)}% of ${stat.n} finished ${stat.n === 1 ? 'task was' : 'tasks were'} Q2`
      : 'no tasks finished')))
    return bar
  })
  const target = base - Q2_TARGET * height
  $('s-trend').replaceChildren(
    ...bars,
    svg('line', {x1: 0, x2: 132, y1: base + 0.5, y2: base + 0.5, style: 'stroke:var(--line)'}),
    svg('line', {x1: 0, x2: 132, y1: target, y2: target, 'stroke-dasharray': '2 3', style: 'stroke:var(--muted)'}),
  )
  $('s-q2').textContent = q2Label(weekShare(store, weeks[5]))
}

/* ---------- ideas ---------- */

const denverTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

function ideaWhen(idea) {
  const at = new Date(idea.createdAt)
  if (idea.createdAt && !Number.isNaN(at.getTime())) return denverTime.format(at)
  return idea.createdOn ? formatShort(parseDay(idea.createdOn)) : ''
}

function renderIdeas() {
  const n = store.ideas.length
  $('idea-count').textContent = `${n} saved`
  setMeta('ideas', n && `${n} saved`)
  if (!n) return paint($('ideas-body'), h('div', {class: 'blank'}, 'Nothing here yet. Drop a thought as soon as it shows up.'))
  paint($('ideas-body'), h('ul', {class: 'idea-list'}, store.ideas.map(({id, text, ...idea}) => {
    const li = h('li', {class: 'idea'},
      h('div', {class: 'idea-text'}, text, h('span', {class: 'idea-when'}, ideaWhen(idea))),
      h('div', {class: 'act'},
        iconButton('✎', 'Edit idea', () => openEditor(el => li.replaceChildren(el), {
          cls: 'item-editor',
          fields: [{label: 'Edit this thought', placeholder: 'Edit this thought', value: byId(store.ideas, id)?.text, rows: 3}],
          onCancel: renderIdeas,
          onSave: value => {
            if (!value.trim()) return false
            const target = byId(store.ideas, id)
            if (target) target.text = value.trim()
            renderIdeas()
            queueSave()
          },
        })),
        iconButton('✕', 'Delete idea', () => change(() => removeById(store.ideas, id)))))
    return li
  })))
}

async function addIdea() {
  const input = $('idea-text')
  const text = input.value.trim()
  if (!text) return
  const idea = {id: uniqueListId('idea', store.ideas), text, createdAt: now().toISOString(), createdOn: todayISO()}
  input.value = ''
  input.focus()
  const saved = await optimistic(() => store.ideas.unshift(idea), () => removeById(store.ideas, idea.id))
  if (!saved && !input.value) input.value = text
}

/* ---------- tasks ---------- */

async function addTask(title, due = '', role = '') {
  const task = {
    id: uniqueSlug(title, store.tasks), title, due, done: false, doneOn: null, doneQuadrant: null,
    important: true, area: 'other', project: '', role,
    reason: "Not auto-sorted. Tap ⇅ if it isn't important", createdAt: now().toISOString(),
  }
  return optimistic(() => store.tasks.push(task), () => removeById(store.tasks, task.id))
}

function dropCompleted(task) {
  const i = store.completedTasks.findIndex(c =>
    c.title === task.title && c.doneOn === task.doneOn && c.doneQuadrant === task.doneQuadrant)
  if (i >= 0) store.completedTasks.splice(i, 1)
}

function setTaskDone(task, done) {
  if (!done) {
    dropCompleted(task)
    Object.assign(task, {done: false, doneOn: null, doneQuadrant: null})
    return
  }
  Object.assign(task, {doneQuadrant: quadrant(task, today()), done: true, doneOn: todayISO()})
  const {title, doneOn, doneQuadrant} = task
  if (!store.completedTasks.some(c => c.title === title && c.doneOn === doneOn && c.doneQuadrant === doneQuadrant)) {
    store.completedTasks.unshift({title, doneOn, doneQuadrant})
  }
}

function taskRow(task, day) {
  const {id} = task
  const edit = fn => () => change(() => {
    const target = byId(store.tasks, id)
    if (target) fn(target)
  })
  const due = dueLabel(task.due, day)
  const ranked = store.priorities.length > 0
  const why = [!ranked && task.project, task.reason].filter(Boolean).join(' · ')
  return h('li', {class: `task${task.done ? ' done' : ''}`, 'data-id': id},
    h('input', {type: 'checkbox', checked: !!task.done, 'aria-label': `Done: ${task.title}`, 'data-k': `${id}:done`,
      onchange: event => {
        const {checked} = event.target
        if (checked) justChecked = `${id}:done`
        edit(t => setTaskDone(t, checked))()
      }}),
    h('div', {class: 'tt'}, h('span', {}, task.title), why && h('span', {class: 'why'}, why)),
    h('div', {class: 'meta'},
      due && h('span', {class: `due${!task.done && urgent(task, day) ? ' hot' : ''}`}, due),
      store.roles.length > 0 && button(`chip${TAGS.role.name(task.role) ? '' : ' unset'}`, TAGS.role.name(task.role) || 'No role',
        edit(t => { t.role = cycle(TAGS.role.values(), t.role ?? '') }), {title: 'Change role', 'data-k': `${id}:role`}),
      button('chip', areaName(task.area), edit(t => { t.area = cycle(AREA_CYCLE, t.area) }),
        {title: 'Change life area', 'data-k': `${id}:area`}),
      ranked && button(`chip${task.project ? '' : ' unset'}`, task.project || 'No priority',
        edit(t => { t.project = cycle(TAGS.priority.values(), t.project ?? '') }), {title: 'Change priority', 'data-k': `${id}:priority`})),
    h('div', {class: 'act'},
      iconButton('⇅', task.important === false ? 'Mark important' : 'Mark not important', edit(t => {
        t.important = t.important === false
        t.reason = t.important ? 'Marked important by you' : 'Marked not important by you'
      }), {'data-k': `${id}:flip`}),
      iconButton('✕', 'Remove task', edit(t => {
        if (t.done) dropCompleted(t)
        removeById(store.tasks, id)
      }))))
}

function renderMatrix() {
  const day = today()
  const {buckets} = openCounts(store.tasks, day)
  const shown = store.tasks.filter(t => visible(t, day)).sort((a, b) =>
    !!a.done - !!b.done || (a.due || '9999').localeCompare(b.due || '9999'))
  const focused = document.activeElement?.dataset?.k
  for (const q of [1, 2, 3, 4]) {
    document.querySelector(`[data-count="${q}"]`).textContent = buckets[q] || ''
    document.querySelector(`[data-count="${q}"]`).hidden = !buckets[q]
    const rows = shown.filter(t => quadrant(t, day) === q)
    paint($(`q${q}`), rows.length
      ? h('ul', {}, rows.map(t => taskRow(t, day)))
      : h('div', {class: 'empty'}, q === 2 ? 'Nothing scheduled yet. This is the quadrant to protect.' : 'Clear.'))
  }
  // A flipped task lands in another quadrant; keep the keyboard on it.
  if (focused && document.activeElement === document.body) {
    [...document.querySelectorAll('.matrix [data-k]')].find(el => el.dataset.k === focused)?.focus({preventScroll: true})
  }
  setMeta('schedule', buckets[2] && `${buckets[2]} open`)
}

/* ---------- habits ---------- */

function toggleHabit(habitId, day) {
  const entry = store.habitlog[day] ??= {date: day, done: {}}
  entry.done ??= {}
  if (entry.done[habitId]) delete entry.done[habitId]
  else entry.done[habitId] = true
}

let weeksBack = 0 // which week the grid shows; 0 is this one

function renderHabits() {
  const {habits, habitlog} = store
  setMeta('habits', habits.length && plural(habits.length, 'habit'))
  if (!habits.length) return paint($('habits-body'), h('div', {class: 'blank'}, 'No daily habits yet. Use Edit habits to add them.'))
  const day = today()
  const todayIso = isoDay(day)
  const first = addDays(weekStart(day), -7 * weeksBack)
  const days = Array.from({length: 7}, (_, i) => addDays(first, i))
  const step = by => () => {
    weeksBack += by
    renderHabits()
  }
  paint($('habits-body'),
    h('div', {class: 'week-bar'},
      button('round', '‹', step(1), {'aria-label': 'Earlier week', 'data-k': 'week-back'}),
      h('span', {'aria-live': 'polite'}, weeksBack ? `${formatShort(days[0])} – ${formatShort(days[6])}` : 'This week'),
      button('round', '›', step(-1), {'aria-label': 'Later week', disabled: !weeksBack, 'data-k': 'week-next'})),
    h('div', {},
      h('div', {class: 'habit days'}, h('span'), days.map(d => {
        const now = isoDay(d) === todayIso
        return h('span', {class: now ? 'now' : ''}, now ? 'Today' : d.toLocaleDateString('en-US', {weekday: 'short'}).slice(0, 2))
      }), h('span')),
      habits.map(habit => {
        const n = streak(habitlog, habit.id, day)
        return h('div', {class: 'habit'},
          h('div', {class: 'hn'}, habit.name,
            tagChips(['role', 'area', 'priority'], habit, habit.id, () => byId(store.habits, habit.id))),
          days.map(d => {
            const iso = isoDay(d)
            const on = !!habitlog[iso]?.done?.[habit.id]
            const state = `${on ? ' on' : ''}${iso === todayIso ? ' today' : ''}${iso > todayIso ? ' future' : ''}`
            const key = `${habit.id}:${iso}`
            return button(`cell${state}`, on ? icon(CHECK) : iso === todayIso ? icon(LEAF) : '', () => {
              if (!on) justChecked = key
              change(() => toggleHabit(habit.id, iso))
            }, {'aria-label': `${habit.name}, ${formatShort(d)}`, 'aria-pressed': String(on), disabled: iso > todayIso, 'data-k': key})
          }),
          h('div', {class: 'streak'}, icon(LEAF), h('span', {}, h('b', {}, String(n)), n === 1 ? ' day' : ' days')))
      })))
}

// Rebuild a named list from textarea lines, keeping whatever already belongs to each name.
function renameList(list, text, fresh) {
  const next = []
  for (const name of uniqueLines(text)) {
    const existing = list.find(item => item.name.trim().toLowerCase() === name.toLowerCase())
    next.push(existing ? {...existing, name} : {id: uniqueSlug(name, [...list, ...next]), name, ...fresh})
  }
  return next
}

/* ---------- priorities and roles ---------- */

function renderPriorities() {
  const {priorities} = store
  setMeta('priorities', priorities.length ? String(priorities.length) : '')
  paint($('priorities-body'), priorities.length
    ? h('ol', {class: 'prio'}, priorities.map((name, i) => h('li', {},
      h('span', {class: 'rank'}, String(i + 1)), h('span', {class: 'pname'}, name), linksLine({priority: name}))))
    : h('div', {class: 'blank'}, 'No priorities yet. Use Edit to rank what matters most right now.'))
}

function renderRoles() {
  const {roles, tasks} = store
  const week = weekDays(today())
  $('roles-week').textContent = `${formatShort(parseDay(week[0]))} – ${formatShort(parseDay(week[6]))}`
  setMeta('roles', roles.length && plural(roles.length, 'role'))
  if (!roles.length) return paint($('roles-body'), h('div', {class: 'blank'}, 'No roles yet. Use Edit roles to list the hats you wear.'))
  paint($('roles-body'), h('ul', {class: 'roles'}, roles.map(role => {
    const items = role.items ?? []
    const list = h('ul', {class: 'role-items'}, items.length
      ? items.map(item => {
        const on = tasks.some(t => !t.done && t.role === role.id && t.title === item)
        return h('li', {}, h('span', {class: 'it'}, item),
          button('send', on ? 'On matrix' : '→ Matrix', () => addTask(item, '', role.id), {disabled: on}))
      })
      : h('li', {class: 'blank'}, 'No goals or to-dos yet.'))
    return h('li', {class: 'role'},
      h('div', {class: 'role-top'},
        h('span', {class: 'role-name'}, role.name),
        button('btn-link', 'Edit', () => openEditor(el => list.replaceWith(el), {
          fields: [{label: `Goals and to-dos for ${role.name}`, value: items.join('\n')}],
          hint: 'Goals and to-dos, one per line',
          onCancel: renderRoles,
          onSave: text => {
            const target = byId(store.roles, role.id)
            if (target) target.items = parseLines(text)
            renderRoles()
            queueSave()
          },
        }), {'aria-label': `Edit ${role.name}`})),
      linksLine({role: role.id}), list)
  })))
}

/* ---------- quarterly goals ---------- */

const goalKey = g => g.id || g.text
const findQuarterGoal = (sectionId, key) => byId(store.quarterlyGoals, sectionId)?.goals.find(g => goalKey(g) === key)

function takeQuarterGoal(sectionId, key) {
  const goals = byId(store.quarterlyGoals, sectionId)?.goals ?? []
  const i = goals.findIndex(g => goalKey(g) === key)
  return i < 0 ? null : goals.splice(i, 1)[0]
}

function quarterGoalRow(section, goal) {
  const key = goalKey(goal)
  const find = () => findQuarterGoal(section.id, key)
  const li = h('li', {class: 'qgoal'},
    button('gcheck', '', () => change(() => {
      const hit = takeQuarterGoal(section.id, key)
      if (!hit) return
      store.achieved.unshift({
        text: hit.text, area: 'quarterly', horizon: 'quarterly', sectionId: section.id, sectionName: section.name,
        goalId: hit.id ?? '', role: hit.role ?? '', priority: hit.priority ?? '', doneOn: todayISO(),
      })
    }), {title: 'Hit', 'aria-label': `Hit: ${goal.text}`}),
    h('div', {class: 'gt'}, goal.text, tagChips(['role', 'priority'], goal, `${section.id}:${key}`, find)),
    h('div', {class: 'act'},
      iconButton('✎', 'Edit goal', () => openEditor(el => li.replaceChildren(el), {
        cls: 'item-editor',
        fields: [{label: 'Edit goal', value: find()?.text, input: true}],
        onCancel: renderQuarterly,
        onSave: text => {
          if (!text.trim()) return false
          const target = find()
          if (target) target.text = text.trim()
          renderQuarterly()
          queueSave()
        },
      })),
      iconButton('✕', 'Remove goal', () => change(() => takeQuarterGoal(section.id, key)))))
  return li
}

function quarterCard(section) {
  const {id, name} = section
  const bar = h('div', {class: 'bar'}, h('h3', {}, name), h('div', {class: 'qcard-actions'},
    button('btn-link', 'Rename', () => openEditor(el => bar.replaceWith(el), {
      fields: [{label: 'Section name', value: name, input: true}],
      onCancel: renderQuarterly,
      onSave: text => {
        if (!text.trim()) return false
        const target = byId(store.quarterlyGoals, id)
        if (target) target.name = text.trim()
        renderQuarterly()
        queueSave()
      },
    }), {'aria-label': `Rename ${name}`}),
    button('btn-link', 'Delete', () => change(() => removeById(store.quarterlyGoals, id)), {'aria-label': `Delete ${name}`})))
  const input = h('input', {type: 'text', placeholder: 'Add a goal', 'aria-label': `Add a goal to ${name}`, autocomplete: 'off', 'data-k': `${id}:new`})
  const add = async event => {
    event.preventDefault()
    const text = input.value.trim()
    if (!text) return
    const goal = {id: uniqueListId('qgoal', store.quarterlyGoals.flatMap(s => s.goals)), text}
    input.value = ''
    const saved = await optimistic(() => byId(store.quarterlyGoals, id)?.goals.push(goal), () => takeQuarterGoal(id, goal.id))
    if (saved) return
    const again = [...document.querySelectorAll('.qgoal-add input')].find(el => el.dataset.k === `${id}:new`)
    if (again && !again.value) again.value = text
  }
  return h('div', {class: 'qcard', 'data-section': id}, bar,
    section.goals.length
      ? h('ul', {class: 'wins'}, section.goals.map(g => quarterGoalRow(section, g)))
      : h('div', {class: 'blank'}, 'None yet.'),
    h('form', {class: 'qgoal-add', onsubmit: add}, input, h('button', {type: 'submit', class: 'btn'}, 'Add')))
}

function renderQuarterly() {
  const sections = store.quarterlyGoals
  const goals = quarterlyGoalCount(store)
  $('quarterly-title').textContent = quarterlyHeading()
  setMeta('quarterly', goals ? plural(goals, 'goal') : sections.length && plural(sections.length, 'section'))
  paint($('quarterly-body'), sections.length
    ? h('div', {class: 'qgoals', 'data-count': String(sections.length)}, sections.map(quarterCard))
    : h('div', {class: 'quarter-empty blank'}, 'No quarterly sections yet. Add a section, then list the goals you want to hit this quarter.'))
}

async function addQuarterSection() {
  const input = $('quarter-name')
  const name = input.value.trim()
  if (!name) return
  const section = {id: uniqueListId('quarter', store.quarterlyGoals), name, goals: []}
  input.value = ''
  const saved = await optimistic(() => store.quarterlyGoals.push(section), () => removeById(store.quarterlyGoals, section.id))
  if (!saved && !input.value) input.value = name
}

/* ---------- life-area goals ---------- */

// Edit one area in its current three-horizon shape, upgrading an older flat list on the way.
function editArea(area, fn) {
  const goals = goalsOf(store, area)
  fn(goals)
  store.goals[area] = goals
}

function areaGoalRow(area, hz, goal) {
  const find = () => {
    const goals = goalsOf(store, area)
    store.goals[area] = goals
    return goals[hz].find(g => g.text === goal.text)
  }
  return h('li', {},
    button('gcheck', '', () => change(() => editArea(area, goals => {
      const i = goals[hz].findIndex(g => g.text === goal.text)
      if (i < 0) return
      const [{text, role = '', priority = ''}] = goals[hz].splice(i, 1)
      store.achieved.unshift({text, area, horizon: hz, role, priority, doneOn: todayISO()})
    })), {title: 'Mark accomplished', 'aria-label': `Mark accomplished: ${goal.text}`}),
    h('div', {class: 'gt'}, goal.text, tagChips(['role', 'priority'], goal, `${area}:${hz}:${goal.text}`, find)))
}

function editAreaGoals(area, name, panel) {
  expandFold('goals')
  expandFold(`goal-${area}`)
  openEditor(el => panel.replaceChildren(el), {
    fields: HZ.map(({k, name: label}) => ({
      label: `${name}: ${label}`, caption: label, rows: 3, value: goalsOf(store, area)[k].map(g => g.text).join('\n'),
    })),
    hint: 'One goal per line',
    onCancel: renderGoals,
    onSave: (...texts) => {
      editArea(area, goals => {
        const old = HZ.flatMap(({k}) => goals[k].map(g => ({...g, hz: k})))
        HZ.forEach(({k}, i) => {
          goals[k] = uniqueLines(texts[i]).map(text => {
            const matches = old.filter(g => sameText(g.text, text))
            const {hz, ...kept} = matches.find(g => g.hz === k) ?? matches[0] ?? {}
            return {...kept, text}
          })
        })
      })
      renderGoals()
      queueSave()
    },
  })
}

function renderGoals() {
  const total = allGoals(store).length
  setMeta('goals', total && plural(total, 'goal'))
  paint($('areas'), AREAS.map(({key, name}) => {
    const goals = goalsOf(store, key)
    const n = HZ.reduce((sum, {k}) => sum + goals[k].length, 0)
    const panel = h('div', {class: 'fold-panel'},
      HZ.map(({k, name: label}) => h('div', {class: 'hz'}, h('div', {class: 'hz-label'}, label),
        h('ul', {class: 'goal-list checkable'}, goals[k].length
          ? goals[k].map(g => areaGoalRow(key, k, g))
          : h('li', {class: 'blank'}, 'None yet.')))),
      linksLine({area: key}))
    return h('div', {class: 'area fold', 'data-fold': `goal-${key}`},
      h('div', {class: 'bar'},
        h('button', {type: 'button', class: 'fold-btn', 'data-k': `fold-${key}`}, h('h3', {}, name),
          h('span', {class: 'fold-meta'}, n ? plural(n, 'goal') : 'None'), h('span', {class: 'fold-chevron', 'aria-hidden': 'true'})),
        button('btn-link', 'Edit', () => editAreaGoals(key, name, panel), {'aria-label': `Edit ${name} goals`})),
      panel)
  }))
  applyFolds()
}

/* ---------- mission ---------- */

function renderMission() {
  setMeta('mission', store.mission ? 'Set' : 'Empty')
  paint($('mission-body'), store.mission
    ? h('p', {class: 'mission-text'}, store.mission)
    : h('p', {class: 'mission-text blank'}, 'Your mission statement goes here. Tasks are judged against it.'))
}

/* ---------- accomplished ---------- */

function restoreWin(win) {
  const i = store.achieved.findIndex(a => jsonEq(a, win))
  if (i < 0) return
  store.achieved.splice(i, 1)
  const {text, role = '', priority = ''} = win
  if (win.area === 'quarterly') {
    const sections = store.quarterlyGoals
    let section = sections.find(s => s.id === win.sectionId)
      ?? sections.find(s => win.sectionName && sameText(s.name, win.sectionName))
    if (!section) {
      section = {id: win.sectionId || uniqueListId('quarter', sections), name: win.sectionName || 'Restored', goals: []}
      sections.push(section)
    }
    const all = sections.flatMap(s => s.goals)
    const id = win.goalId && !byId(all, win.goalId) ? win.goalId : uniqueListId('qgoal', all)
    section.goals.push({id, text, role, priority})
    return
  }
  const area = AREAS.some(a => a.key === win.area) ? win.area : 'physical'
  const hz = HZ.some(z => z.k === win.horizon) ? win.horizon : 'y1'
  editArea(area, goals => goals[hz].push({text, role, priority}))
}

function renderWins() {
  const {achieved} = store
  $('win-count').textContent = `${achieved.length} done`
  setMeta('accomplished', achieved.length && `${achieved.length} done`)
  if (!achieved.length) {
    return paint($('wins-body'), h('div', {class: 'blank'}, 'Nothing here yet. Check off a goal above and it lands here with the date you finished it.'))
  }
  const newest = [...achieved].sort((a, b) => (b.doneOn || '').localeCompare(a.doneOn || ''))
  paint($('wins-body'), h('ul', {class: 'wins'}, newest.map(win => {
    const quarterly = win.area === 'quarterly'
    const line = [
      quarterly ? win.sectionName : areaName(win.area),
      quarterly ? 'Quarterly' : HZ.find(z => z.k === win.horizon)?.name,
      longDate(win.doneOn),
    ].filter(Boolean).join(' · ')
    return h('li', {class: 'win'}, h('span', {class: 'mark-ok'}, icon(CHECK)),
      h('div', {class: 'wt'}, win.text, h('span', {class: 'wm'}, line)),
      button('btn-link', 'Reopen', () => change(() => restoreWin(win)), {'aria-label': `Reopen ${win.text}`}))
  })))
}

/* ---------- bucket list ---------- */

function renderBucket() {
  const items = store.bucketList
  const open = items.filter(i => !i.done).length
  $('bucket-count').textContent = `${open} open · ${items.length} total`
  setMeta('bucket', items.length && `${open} open`)
  if (!items.length) {
    return paint($('bucket-body'), h('div', {class: 'blank'}, 'Nothing on the list yet. Add the things you want to do someday.'))
  }
  paint($('bucket-body'), h('ul', {class: 'bucket-list'}, items.map(({id, text, note, done, doneOn}) => {
    const li = h('li', {class: `bucket-item${done ? ' done' : ''}`},
      h('input', {type: 'checkbox', checked: !!done, 'aria-label': `Done: ${text}`, 'data-k': `${id}:done`,
        onchange: event => {
          const {checked} = event.target
          if (checked) justChecked = `${id}:done`
          change(() => Object.assign(byId(store.bucketList, id) ?? {}, {done: checked, doneOn: checked ? todayISO() : null}))
        }}),
      h('div', {class: 'bucket-text'}, h('span', {}, text), note && h('span', {class: 'why'}, note),
        done && doneOn && h('span', {class: 'bucket-meta'}, `Done ${longDate(doneOn)}`)),
      h('div', {class: 'act'},
        iconButton('✎', 'Edit item', () => {
          const item = byId(store.bucketList, id)
          openEditor(el => li.replaceChildren(el), {
            cls: 'item-editor',
            fields: [{label: 'Item', value: item?.text, input: true}, {label: 'Note', placeholder: 'Optional note', value: item?.note, rows: 2}],
            hint: 'Note is optional',
            onCancel: renderBucket,
            onSave: (newText, newNote) => {
              if (!newText.trim()) return false
              Object.assign(byId(store.bucketList, id) ?? {}, {text: newText.trim(), note: newNote.trim()})
              renderBucket()
              queueSave()
            },
          })
        }),
        iconButton('✕', 'Delete item', () => change(() => removeById(store.bucketList, id)))))
    return li
  })))
}

async function addBucketItem() {
  const [textInput, noteInput] = [$('bucket-text'), $('bucket-note')]
  const text = textInput.value.trim()
  const note = noteInput.value.trim()
  if (!text) return
  const item = {id: uniqueListId('bucket', store.bucketList), text, note, done: false, doneOn: null, createdAt: now().toISOString()}
  textInput.value = noteInput.value = ''
  textInput.focus()
  const saved = await optimistic(() => store.bucketList.push(item), () => removeById(store.bucketList, item.id))
  if (!saved && !textInput.value) [textInput.value, noteInput.value] = [text, note]
}

/* ---------- vision board ---------- */

const readAsDataURL = file => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = reject
  reader.readAsDataURL(file)
})

// Shrink a photo on this device so it fits inside store.json as a JPEG data URL.
async function compressVisionFile(file) {
  if (!file.type.startsWith('image/')) throw new Error('Choose a photo file.')
  const image = new Image()
  try {
    image.src = await readAsDataURL(file) // the page's security policy does not allow blob: images
    await image.decode()
  } catch {
    throw new Error('Could not read that photo. Try a JPEG or PNG.')
  }
  const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  let quality = 0.78
  let url = canvas.toDataURL('image/jpeg', quality)
  while (url.length > 120_000 && quality > 0.52) {
    quality -= 0.08
    url = canvas.toDataURL('image/jpeg', quality)
  }
  if (!isVisionImageUrl(url)) throw new Error('That photo is still too large after resizing. Try a smaller image.')
  return url
}

// The add form and the lightbox editor. onSubmit gets the finished fields.
function visionForm({cls, tile, submitLabel, hint, onSubmit, onCancel}) {
  const field = (label, value, placeholder = label) => {
    const el = h('input', {type: 'text', placeholder, 'aria-label': label, autocomplete: 'off'})
    el.value = value ?? ''
    return el
  }
  const title = field('Title', tile?.title)
  const caption = field('Short caption', tile?.caption)
  const tag = field('Optional tag', tile?.tag, 'Optional tag, e.g. 2027 · Fitness')
  const file = h('input', {type: 'file', accept: 'image/*', class: 'vision-file', 'aria-label': 'Photo'})
  const url = h('input', {type: 'url', placeholder: 'https://…', 'aria-label': 'Image URL', autocomplete: 'off'})
  const isLink = /^https:/i.test(tile?.imageUrl ?? '')
  if (isLink) url.value = tile.imageUrl
  const error = h('p', {class: 'vision-error', role: 'alert', style: 'margin:0'})
  const submit = h('button', {type: 'submit', class: 'btn'}, submitLabel)

  let kind = tile?.kind === 'quote' ? 'quote' : isLink ? 'url' : 'upload'
  const kinds = [['upload', tile ? 'Replace photo' : 'Upload photo'], ['url', 'Image URL'], ['quote', 'Quote / principle']]
  const pills = kinds.map(([value, label]) => button('vision-kind', label, () => pick(value)))
  function pick(value) {
    kind = value
    pills.forEach((pill, i) => pill.setAttribute('aria-pressed', String(kinds[i][0] === kind)))
    file.hidden = kind !== 'upload'
    url.hidden = kind !== 'url'
    error.textContent = ''
  }
  pick(kind)

  async function imageUrl() {
    if (kind === 'quote') return ''
    if (kind === 'url') {
      const value = url.value.trim()
      if (!/^https:\/\//i.test(value) || !isVisionImageUrl(value)) throw new Error('Paste an https:// image URL.')
      return value
    }
    if (file.files[0]) return compressVisionFile(file.files[0])
    if (tile?.imageUrl) return tile.imageUrl
    throw new Error('Choose a photo to upload.')
  }

  const form = h('form', {class: cls, novalidate: true, onsubmit: async event => {
    event.preventDefault()
    if (submit.disabled) return
    error.textContent = ''
    if (!title.value.trim()) {
      error.textContent = 'Add a title.'
      return title.focus()
    }
    submit.disabled = true
    try {
      const image = await imageUrl()
      await onSubmit({
        title: title.value.trim(), caption: caption.value.trim(), tag: tag.value.trim(), imageUrl: image, kind: image ? 'image' : 'quote',
      }, message => { error.textContent = message })
    } catch (err) {
      error.textContent = err.message
    }
    submit.disabled = false
  }},
    h('div', {class: 'vision-kinds', role: 'group', 'aria-label': 'Tile type'}, pills),
    title, caption, tag, file, url, error,
    h('div', {class: 'row'}, h('span', {class: 'hint'}, hint), button('btn ghost', 'Cancel', onCancel), submit))
  form.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onCancel()
  })
  return {form, focus: () => title.focus()}
}

function closeVisionAdd() {
  $('vision-add').replaceChildren()
  $('vision-open').hidden = false
}

function openVisionAdd() {
  expandFold('vision')
  $('vision-open').hidden = true
  const {form, focus} = visionForm({
    cls: 'vision-add', submitLabel: 'Add tile', hint: 'Photos are resized on this device before they save.',
    onCancel: closeVisionAdd,
    onSubmit: async (fields, fail) => {
      const tile = {id: uniqueListId('vision', store.visionBoard), ...fields, createdAt: now().toISOString()}
      const saved = await optimistic(() => store.visionBoard.push(tile), () => removeById(store.visionBoard, tile.id))
      if (saved) closeVisionAdd()
      else fail($('status').textContent || OFFLINE)
    },
  })
  $('vision-add').replaceChildren(form)
  focus()
}

// Vision edits save at once and roll back on screen if the save fails.
async function changeVision(edit) {
  const before = clone(store.visionBoard)
  return optimistic(edit, () => { store.visionBoard = before })
}

const moveTile = (id, step) => changeVision(() => {
  const tiles = store.visionBoard
  const from = tiles.findIndex(t => t.id === id)
  const to = from + step
  if (from < 0 || to < 0 || to >= tiles.length) return
  tiles.splice(to, 0, ...tiles.splice(from, 1))
})

const visionMedia = (tile, cls) => (tile.kind === 'image'
  ? h('img', {class: cls, src: tile.imageUrl, alt: tile.title, loading: 'lazy', referrerpolicy: 'no-referrer'})
  : h('div', {class: 'vision-quote'}, h('div', {class: 'mark', 'aria-hidden': 'true'}, '“'), h('div', {class: 'qt'}, tile.caption || tile.title)))

function visionTile(tile, i, count) {
  const {id, title, caption, tag, kind} = tile
  const act = fn => event => {
    event.stopPropagation()
    fn()
  }
  return h('div', {class: 'vision-tile', role: 'button', tabIndex: 0, 'aria-label': `Open ${title}`, 'data-k': `tile:${id}`, 'data-id': id,
    onclick: () => openLightbox(id),
    onkeydown: event => {
      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
      event.preventDefault()
      openLightbox(id)
    }},
    visionMedia(tile, 'vision-photo'),
    h('div', {class: 'vision-copy'},
      tag && h('span', {class: 'vision-tag'}, tag),
      h('div', {class: 'vision-title'}, title),
      caption && kind === 'image' && h('div', {class: 'vision-caption'}, caption)),
    h('div', {class: 'vision-tile-actions'},
      iconButton('‹', `Move ${title} left`, act(() => moveTile(id, -1)), {disabled: i === 0, 'data-k': `${id}:left`}),
      iconButton('›', `Move ${title} right`, act(() => moveTile(id, 1)), {disabled: i === count - 1, 'data-k': `${id}:right`})))
}

function renderVision() {
  const tiles = store.visionBoard
  setMeta('vision', tiles.length && plural(tiles.length, 'tile'))
  paint($('vision-body'), tiles.length
    ? h('div', {class: 'vision-grid'}, tiles.map((t, i) => visionTile(t, i, tiles.length)))
    : h('div', {class: 'vision-empty blank'}, 'No tiles yet. Add a photo, an image URL, or a quote.'))
}

let lightboxId = null

function openLightbox(id) {
  lightboxId = id
  $('lightbox').hidden = false
  renderLightbox()
  $('lightbox-dialog').focus()
}

function closeLightbox() {
  if (!lightboxId) return
  const id = lightboxId
  lightboxId = null
  $('lightbox').hidden = true
  $('lightbox-dialog').replaceChildren()
  document.querySelector(`.vision-tile[data-id="${CSS.escape(id)}"]`)?.focus({preventScroll: true})
}

function renderLightbox() {
  if (!lightboxId) return
  const id = lightboxId
  const tiles = store.visionBoard
  const i = tiles.findIndex(t => t.id === id)
  if (i < 0) return closeLightbox()
  const tile = tiles[i]
  const dialog = $('lightbox-dialog')
  const edit = () => {
    const {form, focus} = visionForm({
      cls: 'vision-add vision-edit', tile, submitLabel: 'Save', hint: 'Save writes the tile immediately.',
      onCancel: () => {
        form.remove()
        renderLightbox()
      },
      onSubmit: async (fields, fail) => {
        const saved = await changeVision(() => Object.assign(byId(store.visionBoard, id) ?? {}, fields))
        if (!saved) return fail($('status').textContent || OFFLINE)
        form.remove()
        renderLightbox()
      },
    })
    dialog.replaceChildren(form)
    focus()
  }
  paint(dialog,
    visionMedia(tile, ''),
    tile.tag && h('span', {class: 'vision-tag'}, tile.tag),
    h('h3', {}, tile.title),
    tile.caption && tile.kind === 'image' && h('div', {class: 'vision-caption'}, tile.caption),
    h('div', {class: 'vision-dialog-bar'},
      h('span', {class: 'hint sub'}, `${i + 1} of ${tiles.length}`),
      button('btn ghost', 'Move left', () => moveTile(id, -1), {disabled: i === 0, 'data-k': 'lb-left'}),
      button('btn ghost', 'Move right', () => moveTile(id, 1), {disabled: i === tiles.length - 1, 'data-k': 'lb-right'}),
      button('btn ghost', 'Edit', edit),
      button('btn ghost', 'Delete', () => {
        closeLightbox()
        changeVision(() => removeById(store.visionBoard, id))
      }),
      button('btn', 'Close', closeLightbox)))
}

/* ---------- rendering ---------- */

// Each entry: the element that holds any open editor, and the function that redraws it.
const SECTIONS = [
  ['week-card', renderWeek], ['plan-card', renderPlan],
  ['today', renderHeader], ['ideas-body', renderIdeas], ['q1', renderMatrix], ['habits-body', renderHabits],
  ['priorities-body', renderPriorities], ['roles-body', renderRoles], ['quarterly-body', renderQuarterly],
  ['areas', renderGoals], ['mission-body', renderMission], ['wins-body', renderWins], ['vision-body', renderVision],
  ['bucket-body', renderBucket],
]
const editorOpen = () => !!document.querySelector(`#app :is(${OPEN_EDITOR}, .vision-add)`) || !!lightboxId || demo.active() || planner.active()
let renderedDay = ''

// Redraw everything except a section someone is typing in.
function renderSafe() {
  renderedDay = todayISO()
  for (const [id, render] of SECTIONS) if (!$(id).querySelector(OPEN_EDITOR)) render()
  if (lightboxId && !$('lightbox-dialog').querySelector('.vision-edit')) renderLightbox()
  applyFolds()
}

const EDITORS = {
  habits: () => ({
    render: renderHabits, fields: [{label: 'Daily habits', value: store.habits.map(x => x.name).join('\n')}], hint: 'One habit per line',
    save: text => { store.habits = renameList(store.habits, text, {role: '', area: '', priority: ''}) },
  }),
  priorities: () => ({
    render: renderPriorities, fields: [{label: 'Priorities', value: store.priorities.join('\n')}], hint: 'Most important first, one per line',
    save: text => { store.priorities = uniqueLines(text) },
  }),
  roles: () => ({
    render: renderRoles, fields: [{label: 'Roles', value: store.roles.map(r => r.name).join('\n')}],
    hint: 'One role per line. Goals and to-dos are kept by name.',
    save: text => { store.roles = renameList(store.roles, text, {items: []}) },
  }),
  mission: () => ({
    render: renderMission, fields: [{label: 'Mission', value: store.mission, rows: 8}],
    save: text => { store.mission = text.trim() },
  }),
}

function editSection(key) {
  const {render, fields, hint, save} = EDITORS[key]()
  expandFold(key)
  openEditor(el => $(`${key}-body`).replaceChildren(el), {
    fields, hint, onCancel: render,
    onSave: text => {
      save(text)
      $(`${key}-body`).replaceChildren()
      renderSafe()
      queueSave()
    },
  })
}

/* ---------- demo, dock, arriving on scroll ---------- */

const demo = createDemo({
  expandFold,
  foldState,
  applyFolds,
  hasTasks: () => !!document.querySelector('.task'),
  writeIdea() {
    expandFold('ideas')
    $('idea-text').focus()
  },
})

/* ---- planning sessions ---- */

// The chosen few, above everything else. Each row is the same task that sits in the matrix.
function renderWeek() {
  const weeks = plannedWeeks(store, today())
  $('week-card').hidden = !weeks.length
  paint($('week-card'), weeks.map(({week, current, label, items}) => h('div', {class: 'paper week-list', 'data-week': week},
    h('div', {class: 'bar'},
      h('h2', {tabindex: '-1'}, current ? ['This week ', h('small', {}, label)] : `Week of ${label}`),
      button('btn-link', 'Edit', event => planner.editWeek(week, event.currentTarget), {'aria-label': `Edit the plan for ${label}`, 'data-k': `week:${week}:edit`})),
    h('ol', {}, items.map(item => commitRow(item, `week:${week}:${item.taskId}`))))))
}

function commitRow({task, taskId, action, roleNow, ...item}, key) {
  const about = [roleNow, whenLabel(item), task && !sameText(task.title, action) && `Task: ${task.title}`, !task && 'No longer on your board']
  return h('li', {class: `commit${task?.done ? ' done' : ''}`},
    h('input', {type: 'checkbox', checked: !!task?.done, disabled: !task, 'aria-label': `Done: ${action}`, 'data-k': key,
      onchange: event => {
        const {checked} = event.target
        if (checked) justChecked = key
        change(() => {
          const target = byId(store.tasks, taskId)
          if (target && !!target.done !== checked) setTaskDone(target, checked)
        })
      }}),
    h('div', {class: 'tt'}, h('span', {}, action), h('span', {class: 'why'}, about.filter(Boolean).join(' · '))))
}

// Everything a weekly plan changes goes in one save. If it fails, all of it comes back off the board.
async function saveWeek(draft) {
  const before = clone(store)
  let after
  let undone = false
  const ok = await optimistic(() => {
    applyWeek(store, draft)
    after = clone(store)
  }, () => {
    undone = true
    store = normalize(mergeStores(after, before, store).store)
  })
  if (ok && weekRecord(store, draft.week)?.savedAt === draft.stamp) return 'saved'
  return undone ? 'failed' : 'conflict' // on a conflict the newer saved copy is already on screen
}

function showWeek(week) {
  const list = document.querySelector(`#week-card [data-week="${week}"]`)
  $('week-card').classList.add('in')
  list?.scrollIntoView({block: 'center'})
  list?.querySelector('h2').focus({preventScroll: true})
}

function renderPlan() {
  const plan = currentPlan(store.plans, todayISO())
  const wins = plan?.wins ?? []
  $('plan-card').hidden = !wins.length
  if (!wins.length) return
  const soon = plan.start > todayISO()
  paint($('plan-card'), h('div', {class: 'paper stacked'},
    h('p', {class: 'eyebrow'}, `${soon ? 'Coming up' : 'Already done, once'}: ${plan.label}`),
    h('ul', {class: 'plan-wins'}, wins.map(win => h('li', {}, win))),
    button('btn-link', 'Read the plan', event => planner.openPlan(byId(store.plans, plan.id), event.currentTarget))))
}

const SPAN_DAYS = {month: 30, quarter: 91, year: 365}

// What the board already knows about the past span, to jog an honest memory.
function reviewFacts(span) {
  const since = isoDay(addDays(today(), -SPAN_DAYS[span]))
  const finished = [...new Map([...store.tasks.filter(t => t.done), ...store.completedTasks].filter(t => t.doneOn >= since).map(t => [t.title, t])).values()]
  const reached = store.achieved.filter(a => a.doneOn >= since)
  const checks = Object.entries(store.habitlog).filter(([date]) => date >= since)
    .reduce((sum, [, entry]) => sum + store.habits.filter(habit => entry.done?.[habit.id]).length, 0)
  const some = list => list.slice(0, 5).join(', ') + (list.length > 5 ? `, and ${list.length - 5} more` : '')
  return [
    finished.length && `You finished ${plural(finished.length, 'task')}: ${some(finished.map(t => t.title))}.`,
    reached.length && `You reached ${plural(reached.length, 'goal')}: ${some(reached.map(a => a.text))}.`,
    checks && `You kept a habit ${plural(checks, 'time')}.`,
  ].filter(Boolean)
}

// Save the plan and put the chosen items where that span lives: tasks, quarterly goals or yearly goals.
function savePlan(plan, chosen) {
  const undo = [() => removeById(store.plans, plan.id)]
  return optimistic(() => {
    store.plans.push(plan)
    for (const {kind, id, name, text, due} of chosen) {
      if (plan.horizon === 'month') {
        if (store.tasks.some(t => !t.done && sameText(t.title, text))) continue
        const task = {
          id: uniqueSlug(text, store.tasks), title: text, due, done: false, doneOn: null, doneQuadrant: null, important: true,
          area: kind === 'area' ? id : 'other', project: '', role: kind === 'role' ? id : '', reason: `Planned for ${plan.label}`, createdAt: plan.createdAt,
        }
        store.tasks.push(task)
        undo.push(() => removeById(store.tasks, task.id))
      } else if (plan.horizon === 'quarter') {
        let section = store.quarterlyGoals.find(s => sameText(s.name, name))
        if (!section) {
          section = {id: uniqueListId('quarter', store.quarterlyGoals), name, goals: []}
          store.quarterlyGoals.push(section)
          const made = section.id
          undo.push(() => removeById(store.quarterlyGoals, made))
        }
        if (section.goals.some(g => sameText(g.text, text))) continue
        const goal = {id: uniqueListId('qgoal', store.quarterlyGoals.flatMap(s => s.goals)), text, role: kind === 'role' ? id : ''}
        section.goals.push(goal)
        const into = section.id
        undo.push(() => takeQuarterGoal(into, goal.id))
      } else {
        const area = kind === 'area' ? id : 'individual'
        if (goalsOf(store, area).y1.some(g => sameText(g.text, text))) continue
        editArea(area, goals => goals.y1.push({text}))
        undo.push(() => editArea(area, goals => { goals.y1 = goals.y1.filter(g => g.text !== text) }))
      }
    }
  }, () => undo.reverse().forEach(back => back()))
}

const planner = createPlanner({h, today, getStore: () => store, areas: AREAS, goalsOf, reviewFacts, savePlan, saveWeek, showWeek})

const DOCK = {top: 'header', habits: '[data-fold="habits"]', goals: '[data-fold="quarterly"]', vision: '[data-fold="vision"]'}

function markDock() {
  const line = innerHeight * 0.4
  const atEnd = scrollY + innerHeight > document.documentElement.scrollHeight - 4
  const passed = Object.keys(DOCK).filter(key => document.querySelector(DOCK[key]).getBoundingClientRect().top <= line)
  const current = atEnd && scrollY > 0 ? 'vision' : passed.at(-1) ?? 'top'
  for (const el of document.querySelectorAll('[data-go]')) el.setAttribute('aria-current', String(el.dataset.go === current))
}

function goTo(key) {
  if (key === 'goals') foldState.quarterly = true
  if (key !== 'top') expandFold(key)
  const top = key === 'top' ? 0 : document.querySelector(DOCK[key]).getBoundingClientRect().top + scrollY - 14
  scrollTo({top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})
}

function revealOnScroll() {
  const io = new IntersectionObserver(entries => {
    for (const {isIntersecting, target} of entries) {
      if (!isIntersecting) continue
      target.classList.add('in')
      io.unobserve(target)
    }
  }, {rootMargin: '0px 0px -6% 0px'})
  document.documentElement.classList.add('anim')
  for (const el of document.querySelectorAll('.reveal')) io.observe(el)
}

/* ---------- start-up ---------- */

async function poll() {
  if (!store || $('app').hidden || document.hidden) return
  greet()
  if (renderedDay !== todayISO()) renderSafe() // the device slept past midnight
  if (dirty && !saving) return runSave()
  if (dirty || saving || editorOpen()) return
  const before = revision
  try {
    const res = await fetch('/api/store')
    if (res.status === 401) return showGate()
    if (!res.ok) return
    const body = await res.json()
    if (body.sha === sha || revision !== before || dirty || saving || editorOpen()) return
    adopt(body.store, body.sha)
    renderSafe()
  } catch {
    // offline; the next poll tries again
  }
}

function startMidnightClock() {
  setTimeout(() => {
    renderSafe()
    startMidnightClock()
  }, msUntilNextDenverDay())
}

let started = false
function start() {
  show('app')
  renderSafe()
  if (started) return planner.restore()
  started = true
  revealOnScroll()
  markDock()
  startMidnightClock()
  demo.firstRun()
  if (!demo.active()) planner.restore()
  setInterval(poll, config.pollMs)
  document.addEventListener('visibilitychange', poll)
  window.addEventListener('focus', poll)
  window.addEventListener('online', poll)
}

async function load() {
  if (store && dirty) { // the session ended with edits waiting; keep them and finish the save
    start()
    return queueSave(true)
  }
  show('boot')
  $('boot-msg').textContent = 'Loading…'
  let body = {}
  try {
    const res = await fetch('/api/store')
    if (res.status === 401) return showGate()
    body = await res.json()
    if (!res.ok) throw new Error()
    adopt(body.store, body.sha)
  } catch {
    $('boot-msg').textContent = body.error || 'Could not load.'
    return
  }
  start()
}

function onSubmit(id, handler) {
  $(id).addEventListener('submit', event => {
    event.preventDefault()
    handler()
  })
}

function wire() {
  onSubmit('login', async () => {
    $('gate-err').textContent = ''
    try {
      const res = await fetch('/api/login', {method: 'POST', headers: HEADERS, body: JSON.stringify({password: $('pw').value})})
      if (!res.ok) {
        $('gate-err').textContent = (await res.json().catch(() => ({}))).error || 'Could not sign in.'
        return
      }
    } catch {
      $('gate-err').textContent = 'Could not reach the server.'
      return
    }
    $('pw').value = ''
    load()
  })
  onSubmit('add', async () => {
    const [titleInput, dueInput] = [$('t-title'), $('t-due')]
    const title = titleInput.value.trim()
    const due = dueInput.value
    if (!title) return
    titleInput.value = dueInput.value = ''
    titleInput.focus()
    if (!(await addTask(title, due)) && !titleInput.value) [titleInput.value, dueInput.value] = [title, due]
  })
  onSubmit('idea-add', addIdea)
  editorKeys($('idea-text'), addIdea)
  onSubmit('quarter-add', addQuarterSection)
  onSubmit('bucket-add', addBucketItem)
  $('vision-open').addEventListener('click', openVisionAdd)

  document.addEventListener('click', event => {
    const edit = event.target.closest('[data-edit]')
    if (edit) return editSection(edit.dataset.edit)
    const key = event.target.closest('.fold-btn')?.closest('[data-fold]').dataset.fold
    if (key && mobile.matches) {
      foldState[key] = !foldState[key]
      applyFolds()
    }
  })
  mobile.addEventListener('change', applyFolds)
  window.addEventListener('scroll', markDock, {passive: true})
  $('demo-btn').addEventListener('click', event => demo.open(event.currentTarget))
  for (const id of ['plan-btn', 'plan-dock']) $(id).addEventListener('click', event => planner.open(event.currentTarget))
  document.querySelector('.dock').addEventListener('click', event => {
    const key = event.target.closest('[data-go]')?.dataset.go
    if (key) goTo(key)
  })
  window.addEventListener('resize', applyFolds)

  $('lightbox').addEventListener('click', event => {
    if (event.target === $('lightbox')) closeLightbox()
  })
  document.addEventListener('keydown', event => {
    if (!lightboxId) return
    if (event.key === 'Escape') return closeLightbox()
    if (event.key !== 'Tab') return
    const stops = [...$('lightbox-dialog').querySelectorAll('button:not(:disabled), input:not([hidden])')]
    const edge = event.shiftKey ? stops[0] : stops.at(-1)
    if (document.activeElement !== edge && $('lightbox-dialog').contains(document.activeElement)) return
    event.preventDefault()
    ;(event.shiftKey ? stops.at(-1) : stops[0])?.focus()
  })

  $('signout').addEventListener('click', async () => {
    if (dirty) await queueSave(true)
    await fetch('/api/logout', {method: 'POST', headers: HEADERS}).catch(() => {})
    planner.forget()
    location.href = '/'
  })
  window.addEventListener('beforeunload', event => {
    if (dirty || saving) event.preventDefault()
  })
  applyFolds()
}

async function boot() {
  wire()
  try {
    config = await (await fetch('/api/config')).json()
  } catch {
    $('boot-msg').textContent = 'Could not reach the server.'
    return
  }
  if (!config.ready) {
    $('setup-needs').replaceChildren(...config.needs.map(need => h('li', {}, need)))
    return show('setup')
  }
  load()
}

boot()
