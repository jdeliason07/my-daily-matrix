// Pure date, quadrant, summary and schema rules. No I/O.
// The server imports this file and also serves it to the browser as /logic.js.
// "Today" is always the America/Denver calendar day.

export const SCHEMA = 'goals-daily-matrix/1'
export const URGENT_DAYS = 2
export const Q2_TARGET = 0.65
export const AREAS = [
  {key: 'physical', name: 'Physical'},
  {key: 'spiritual', name: 'Spiritual'},
  {key: 'financial', name: 'Financial'},
  {key: 'relational', name: 'Relational'},
  {key: 'individual', name: 'Individual'},
]
export const AREA_CYCLE = ['physical', 'spiritual', 'financial', 'relational', 'individual', 'other']
export const PROTECTED_KEYS = ['rules', 'context', 'source', 'habitlogNote', 'completedTasksNote', 'q2HistoryNote', 'q2History']
export const LIST_KEYS = ['ideas', 'bucketList', 'quarterlyGoals', 'plans']
export const VISION_KINDS = ['image', 'quote']
export const VISION_IMAGE_MAX = 180_000 // max characters of one tile's imageUrl
export const STORE_JSON_MAX = 950_000 // max characters of the serialized store
export const HZ = [
  {k: 'y1', name: '2027 Goal'}, // the store key stays "y1"
  {k: 'y5', name: '5 years'},
  {k: 'y30', name: '30-year vision'},
]

export const STARTER_VISION_BOARD = [
  {id: 'vision-focus', title: 'My #1 Priority', caption: 'The one thing this year is about. Edit this tile.', tag: 'Focus', imageUrl: '', kind: 'quote', createdAt: '2027-01-01T00:00:00.000Z'},
  {id: 'vision-health', title: 'Health & Energy', caption: 'Train consistently and protect recovery.', tag: 'Physical', imageUrl: '', kind: 'quote', createdAt: '2027-01-01T00:00:00.000Z'},
  {id: 'vision-growth', title: 'Learn & Grow', caption: 'Read, write, and build something every week.', tag: 'Growth', imageUrl: '', kind: 'quote', createdAt: '2027-01-01T00:00:00.000Z'},
  {id: 'vision-people', title: 'People Who Matter', caption: 'Make time for family, friends, and relationships.', tag: 'Relational', imageUrl: '', kind: 'quote', createdAt: '2027-01-01T00:00:00.000Z'},
  {id: 'vision-adventure', title: 'Next Adventure', caption: 'Pick one trip from the bucket list and plan it.', tag: 'Adventure', imageUrl: '', kind: 'quote', createdAt: '2027-01-01T00:00:00.000Z'},
  {id: 'vision-horizon', title: 'Long-Term Vision', caption: 'Where I want to be in 30 years.', tag: 'Vision', imageUrl: '', kind: 'quote', createdAt: '2027-01-01T00:00:00.000Z'},
]

const DAY_MS = 86_400_000
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
const str = v => (typeof v === 'string' ? v : '')

export const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'item'
export function uniqueSlug(text, items) {
  const taken = new Set(items.map(i => i.id))
  const root = slug(text)
  let id = root
  for (let n = 2; taken.has(id); n++) id = `${root}-${n}`
  return id
}

/* ---------- dates ---------- */

const denverFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric',
})

export function denverParts(now = new Date()) {
  const out = {}
  for (const {type, value} of denverFormat.formatToParts(now)) {
    if (type !== 'literal') out[type] = Number(value)
  }
  const {year, month, day, hour, minute, second} = out
  return {year, month, day, hour, minute, second}
}

export const pad = n => String(n).padStart(2, '0')

export function denverISODate(now = new Date()) {
  const p = denverParts(now)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

// A Date whose local Y-M-D equals the Denver day, so date-only math is safe.
export function todayDenver(now = new Date()) {
  const p = denverParts(now)
  return new Date(p.year, p.month - 1, p.day)
}

export const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function parseDay(iso) {
  const [y, m, d] = String(iso).split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const daysUntil = (due, today) => Math.round((parseDay(due) - today) / DAY_MS)
export const weekStart = d => addDays(d, -d.getDay())
export const weekKey = d => isoDay(weekStart(d))

export function weekDays(today) {
  const start = weekStart(today)
  return Array.from({length: 7}, (_, i) => isoDay(addDays(start, i)))
}

export const last7 = today => Array.from({length: 7}, (_, i) => addDays(today, i - 6))

export function trendWeeks(today) {
  const start = weekStart(today)
  return Array.from({length: 6}, (_, i) => isoDay(addDays(start, (i - 5) * 7)))
}

export const formatLong = d => d.toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric'})
export const formatShort = d => d.toLocaleDateString('en-US', {month: 'short', day: 'numeric'})

export function msUntilNextDenverDay(now = new Date()) {
  const start = now.getTime()
  const today = denverISODate(now)
  let lo = start
  let hi = start + 36 * 3_600_000
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (denverISODate(new Date(mid)) === today) lo = mid
    else hi = mid
  }
  return Math.max(1000, hi - start + 1500)
}

/* ---------- urgency and quadrants ---------- */

export const urgent = (task, today) => !!task.due && daysUntil(task.due, today) <= URGENT_DAYS

export function quadrant(task, today) {
  const important = task.important !== false
  if (urgent(task, today)) return important ? 1 : 3
  return important ? 2 : 4
}

export const visible = (task, today) => !task.done || task.doneOn === isoDay(today)

export function dueLabel(due, today) {
  if (!due) return ''
  const n = daysUntil(due, today)
  if (n < 0) return `${-n}d overdue`
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n < 7) return parseDay(due).toLocaleDateString('en-US', {weekday: 'short'})
  return formatShort(parseDay(due))
}

export const areaName = key => AREAS.find(a => a.key === key)?.name ?? 'Other'

export function openCounts(tasks, today) {
  const buckets = {1: 0, 2: 0, 3: 0, 4: 0}
  for (const task of tasks) {
    if (!task.done && visible(task, today)) buckets[quadrant(task, today)]++
  }
  return {doNow: buckets[1], open: buckets[1] + buckets[2] + buckets[3] + buckets[4], buckets}
}

/* ---------- weekly Q2 share ---------- */

export function doneRecords(store) {
  const seen = new Set()
  const out = []
  const finished = (store.tasks ?? []).filter(t => t.done && t.doneOn)
  for (const {title, doneOn, doneQuadrant} of [...finished, ...(store.completedTasks ?? [])]) {
    const key = `${title}|${doneOn}|${doneQuadrant}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({title, doneOn, doneQuadrant})
  }
  return out
}

export function weekShare(store, weekOf) {
  const individuals = doneRecords(store).filter(r => r.doneOn && weekKey(parseDay(r.doneOn)) === weekOf)
  const hist = (store.q2History ?? []).find(h => h.weekOf === weekOf)
  if (hist && (individuals.length < hist.finished || !individuals.length)) {
    return {n: hist.finished, q2: hist.q2, pct: hist.finished ? hist.q2 / hist.finished : null}
  }
  if (!individuals.length) return {n: 0, q2: 0, pct: null}
  const q2 = individuals.filter(r => r.doneQuadrant === 2).length
  return {n: individuals.length, q2, pct: q2 / individuals.length}
}

export function q2Label(stat) {
  if (stat.pct == null) return 'Q2 share this week: none done yet'
  return `Q2 share this week: ${Math.round(stat.pct * 100)}%, aiming for ${Math.round(Q2_TARGET * 100)}%`
}

/* ---------- habits ---------- */

export function streak(logs, habitId, today) {
  const checked = d => !!logs?.[isoDay(d)]?.done?.[habitId]
  let day = checked(today) ? today : addDays(today, -1)
  let n = 0
  while (n < 400 && checked(day)) {
    n++
    day = addDays(day, -1)
  }
  return n
}

/* ---------- linked activity ---------- */

export function linkCounts(store, m, today) {
  const week = weekDays(today)
  const [kind, value] = Object.entries(m)[0]
  const taskField = kind === 'priority' ? 'project' : kind
  const habits = (store.habits ?? []).filter(h => h[kind] === value)
  const tasks = (store.tasks ?? []).filter(t => t[taskField] === value)
  let checkins = 0
  for (const day of week) {
    for (const h of habits) if (store.habitlog?.[day]?.done?.[h.id]) checkins++
  }
  return {
    habits: habits.length,
    checkins,
    done: tasks.filter(t => t.done && week.includes(t.doneOn)).length,
    open: tasks.filter(t => !t.done).length,
    goals: allGoals(store).filter(g => g[kind] === value).length,
  }
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

export function linkText(c) {
  const parts = []
  if (c.goals) parts.push(plural(c.goals, 'goal'))
  if (c.checkins) parts.push(plural(c.checkins, 'habit check-in'))
  if (c.done) parts.push(plural(c.done, 'task done', 'tasks done'))
  if (c.open) parts.push(`${c.open} open`)
  if (!parts.length) return {text: 'Nothing linked yet', cold: true}
  const text = parts.join(' · ')
  if (c.checkins + c.done + c.open === 0) return {text: `Quiet this week · ${text}`, cold: true}
  return {text, cold: false}
}

/* ---------- goals ---------- */

const asGoal = g => (typeof g === 'string' ? {text: g} : g)
const isGoal = g => isObj(g) && typeof g.text === 'string' && !!g.text.trim()
const goalList = v => (Array.isArray(v) ? v.map(asGoal).filter(isGoal) : [])

export function goalsOf(store, area) {
  const v = store.goals?.[area]
  if (Array.isArray(v)) return {y1: goalList(v), y5: [], y30: []} // legacy flat list
  return {y1: goalList(v?.y1), y5: goalList(v?.y5), y30: goalList(v?.y30)}
}

export function allGoals(store) {
  return AREAS.flatMap(({key}) => {
    const goals = goalsOf(store, key)
    return HZ.flatMap(({k}) => goals[k].map(g => ({...g, area: key, hz: k})))
  })
}

const emptyArea = () => ({y1: [], y5: [], y30: []})
export const emptyGoals = () => Object.fromEntries(AREAS.map(a => [a.key, emptyArea()]))

export function ensureGoals(store, fallback = {}) {
  if (!isObj(store.goals)) store.goals = isObj(fallback.goals) ? structuredClone(fallback.goals) : {}
  for (const {key} of AREAS) {
    if (store.goals[key] == null) {
      store.goals[key] = fallback.goals?.[key] ? structuredClone(fallback.goals[key]) : emptyArea()
    }
  }
  return store
}

export function ensureLists(store, fallback = {}) {
  for (const key of LIST_KEYS) {
    if (!Array.isArray(store[key])) store[key] = Array.isArray(fallback[key]) ? structuredClone(fallback[key]) : []
  }
  return store
}

export function ensureQuarterlyGoals(store, fallback = {}) {
  ensureLists(store, fallback)
  store.quarterlyGoals = store.quarterlyGoals.filter(isObj).map((section, i) => ({
    ...section,
    id: str(section.id) || `quarter-${i + 1}`,
    name: str(section.name).trim() || 'Untitled',
    goals: goalList(section.goals),
  }))
  return store
}

export const quarterlyGoalCount = store =>
  (store.quarterlyGoals ?? []).reduce((n, section) => n + (section.goals?.length ?? 0), 0)

// Dates before 2027-01-01 (Denver) show Q1 2027; afterwards it follows the real quarter.
export function quarterlyPeriod(now = new Date()) {
  const iso = denverISODate(now)
  if (iso < '2027-01-01') return {quarter: 1, year: 2027}
  const p = denverParts(now)
  return {quarter: Math.ceil(p.month / 3), year: p.year}
}

export function quarterlyHeading(now = new Date()) {
  const {quarter, year} = quarterlyPeriod(now)
  return `Goals for Q${quarter} ${year}`
}

/* ---------- vision board ---------- */

export const starterVisionBoard = () => structuredClone(STARTER_VISION_BOARD)

export function isVisionImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > VISION_IMAGE_MAX) return false
  return /^\/vision\/[a-z0-9-]+\.jpg$/.test(value)
    || /^https:\/\/[^\s]+$/i.test(value)
    || /^data:image\/(jpeg|jpg|png|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(value)
}

function asVisionTile(tile, i) {
  if (!isObj(tile) || !str(tile.title).trim()) return null
  const imageUrl = tile.kind !== 'quote' && isVisionImageUrl(tile.imageUrl) ? tile.imageUrl : ''
  return {
    ...tile,
    id: str(tile.id) || `vision-${i + 1}`,
    title: tile.title.trim(),
    caption: str(tile.caption),
    tag: str(tile.tag),
    imageUrl,
    kind: imageUrl ? 'image' : 'quote',
    createdAt: str(tile.createdAt),
  }
}

// An existing array is kept, even an empty one. Only a store that never had the field gets starters.
export function ensureVisionBoard(store, fallback = {}) {
  let tiles = store.visionBoard
  if (!Array.isArray(tiles)) {
    tiles = Array.isArray(fallback.visionBoard) ? structuredClone(fallback.visionBoard) : starterVisionBoard()
  }
  store.visionBoard = tiles.map(asVisionTile).filter(Boolean)
  return store
}

/* ---------- weekly plans ---------- */

// Optional, keyed by the week's Sunday. A save that leaves out a saved week keeps it, so history is never lost.
function ensureWeeklyPlans(store, fallback = {}) {
  const saved = isObj(fallback.weeklyPlans) ? structuredClone(fallback.weeklyPlans) : null
  if (isObj(store.weeklyPlans)) store.weeklyPlans = {...saved, ...store.weeklyPlans}
  else if (saved) store.weeklyPlans = saved
  else delete store.weeklyPlans
  return store
}

// A week holds three to five actions, each with its own role and its own task.
export function assertWeeklyPlans(store) {
  const filled = v => typeof v === 'string' && !!v.trim()
  for (const [week, plan] of Object.entries(store.weeklyPlans ?? {})) {
    const items = plan?.items
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(week) && weekKey(parseDay(week)) === week && filled(plan?.savedAt)
      && Array.isArray(items) && items.length >= 3 && items.length <= 5
      && items.every(i => isObj(i) && [i.roleId, i.role, i.taskId, i.action].every(filled))
      && ['roleId', 'taskId'].every(key => new Set(items.map(i => i[key])).size === items.length)
    if (!ok) throw Object.assign(new Error('weekly plan is not valid'), {code: 'invalid'})
  }
}

/* ---------- whole store ---------- */

// Fill every field an older file may lack. Mutates and returns the store.
export function fillStore(store, fallback = {}) {
  ensureLists(store, fallback)
  ensureGoals(store, fallback)
  ensureQuarterlyGoals(store, fallback)
  ensureVisionBoard(store, fallback)
  ensureWeeklyPlans(store, fallback)
  return store
}

const ARRAY_KEYS = ['tasks', 'priorities', 'roles', 'habits', 'achieved', 'completedTasks', 'ideas', 'bucketList', 'quarterlyGoals', 'visionBoard', 'plans']

export function assertStore(store) {
  const fail = message => {
    throw Object.assign(new Error(message), {code: 'invalid'})
  }
  if (!isObj(store)) fail('store is not an object')
  if (store.schema !== SCHEMA) fail('unknown schema')
  for (const key of ARRAY_KEYS) {
    if (store[key] !== undefined && !Array.isArray(store[key])) fail(`${key} is not a list`)
  }
  for (const tile of store.visionBoard ?? []) {
    if (!isObj(tile)) fail('vision tile is not an object')
    if (tile.imageUrl && !isVisionImageUrl(tile.imageUrl)) fail('vision image is not allowed')
  }
  if (!isObj(store.goals)) fail('goals is not an object')
  if (!isObj(store.habitlog)) fail('habitlog is not an object')
  if (store.weeklyPlans !== undefined && !isObj(store.weeklyPlans)) fail('weeklyPlans is not an object')
}

export function prepareStore(store, now = new Date()) {
  const out = structuredClone(store)
  out.schema = SCHEMA
  out.updatedAt = denverISODate(now)
  fillStore(out)
  out.habitlog = Object.fromEntries(Object.entries(out.habitlog ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  return out
}

export const stringifyStore = store => JSON.stringify(store, null, 2) + '\n'
