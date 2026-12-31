// The iPhone widget's report: a few open tasks and today's habits, read only. No I/O.
// Contract and pairing: README.md, "iPhone widget".
import {createHash} from 'node:crypto'
import {clockOf, denverISODate, habitsToday, quadrant, todayDenver, visible} from './logic.js'

export const TASKS = 3
export const HABITS = 3
export const TITLE_MAX = 55
export const HABIT_MAX = 12
export const REPORT_MAX = 16 * 1024 // bytes

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)

// Bidi controls, zero-width marks and the BOM. Not the zero-width joiner, which holds an emoji together.
const INVISIBLE = /[\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/g
export const clean = value => (typeof value === 'string' ? value : '')
  .replace(INVISIBLE, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/\p{Cs}/gu, '').replace(/\s+/g, ' ').trim()

// Lengths are counted as the phone counts them, and a cut never splits an emoji.
const graphemes = new Intl.Segmenter('en', {granularity: 'grapheme'})
export function clip(value, max, blank) {
  const text = clean(value)
  if (!text) return blank
  if (text.length <= max) return text
  let out = ''
  for (const {segment} of graphemes.segment(text)) {
    if (out.length + segment.length > max - 1) break
    out += segment
  }
  return `${out.trimEnd()}…`
}

// An id the phone can keep its own checkmark under: from the item's id in the store, so it stays the same when the
// list is reordered or the item renamed, and says nothing about it. An item with no id, or one that shares it, is told
// apart by its words, then by its place among those that match.
function opaqueIds(kind, items, words) {
  const count = new Map()
  for (const item of items) count.set(item.id, (count.get(item.id) ?? 0) + 1)
  const seen = new Map()
  return new Map(items.map(item => {
    const own = typeof item.id === 'string' && item.id && count.get(item.id) === 1
    const key = own ? `id|${item.id}` : `words|${item.id ?? ''}|${words(item)}`
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    const hash = createHash('sha256').update(`daily-matrix-widget|${kind}|${key}|${n}`).digest('base64url')
    return [item, `${kind}_${hash.slice(0, 22)}`]
  }))
}

// The habits the board counts today, by the board's own rule: what is due today and, from 4 AM, last night's bedtime.
// Weekly goals and days off are not in it. Whatever still needs an answer comes first, then what was kept, each in the
// board's order. `done` can only say yes or no, so a confirmed miss is left out: shown as "no", it would look unanswered.
function habitsNow(store, habits, at) {
  const {due} = habitsToday({...store, habits}, clockOf(at))
  const shown = [...due.filter(d => d.mark === null), ...due.filter(d => d.mark === true)]
  // A habit can be due twice on the morning its schedule changes: last night and today. It is one line on the phone.
  return shown.filter((d, i) => shown.findIndex(other => other.habit === d.habit) === i)
}

// `at`: when the store was read. Tasks in the board's own order: quadrant, then due date, no date last.
export function personalReport(store, at) {
  const today = todayDenver(at)
  const day = denverISODate(at)
  const tasks = (store.tasks ?? []).filter(isObj)
  const habits = (store.habits ?? []).filter(isObj)
  const taskIds = opaqueIds('task', tasks, t => clean(t.title))
  const habitIds = opaqueIds('habit', habits, h => clean(h.name))
  const due = t => t.due || '9999'
  const next = tasks.filter(t => !t.done && visible(t, today))
    .sort((a, b) => quadrant(a, today) - quadrant(b, today) || due(a).localeCompare(due(b)))
    .slice(0, TASKS)
  return {
    v: 1, feed: 'personal', day, asOf: at.toISOString(),
    tasks: next.map(t => ({id: taskIds.get(t), title: clip(t.title, TITLE_MAX, 'Untitled'), done: false})),
    habits: habitsNow(store, habits, at).slice(0, HABITS).map(({habit, mark}) => ({id: habitIds.get(habit), title: clip(habit.name, HABIT_MAX, 'Habit'), done: mark === true})),
  }
}

// What the phone accepts. Checked before every report is sent; names the fields that break it, never their values.
export function problems(report) {
  const out = []
  const only = (value, keys, at) => {
    if (!isObj(value) || Object.keys(value).sort().join() !== [...keys].sort().join()) out.push(at)
  }
  only(report, ['v', 'feed', 'day', 'asOf', 'tasks', 'habits'], 'report')
  if (out.length) return out
  if (report.v !== 1 || report.feed !== 'personal') out.push('feed')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(report.day)) out.push('day')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(report.asOf)) out.push('asOf')
  for (const [name, most, longest] of [['tasks', TASKS, TITLE_MAX], ['habits', HABITS, HABIT_MAX]]) {
    const list = report[name]
    if (!Array.isArray(list) || list.length > most) {
      out.push(name)
      continue
    }
    for (const item of list) {
      only(item, ['id', 'title', 'done'], name)
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(item?.id)) out.push(`${name}.id`)
      if (typeof item?.title !== 'string' || !item.title || item.title.length > longest || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(item.title)) out.push(`${name}.title`)
      if (typeof item?.done !== 'boolean') out.push(`${name}.done`)
    }
    if (new Set(list.map(item => item?.id)).size !== list.length) out.push(`${name}.id repeated`)
  }
  return out
}
