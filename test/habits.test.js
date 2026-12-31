// Schedules, the morning after, nights on time and last week's count. Every habit, date and target here is made up.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import * as L from '../lib/logic.js'
import {mergeStores} from '../lib/merge.js'
import * as S from '../lib/sleep.js'
import {commitStore, createMemoryDriver} from '../lib/store.js'
import {lastFullWeek, recapText, weekRecap} from '../lib/week.js'

const raw = readFileSync(new URL('./fixtures/store.json', import.meta.url), 'utf8')
const FROM = '2027-05-01'
const HABITS = [
  {id: 'stretch', name: 'Stretching'},
  {id: 'sweets', name: 'No sweets', noun: 'No sweets', schedule: {[FROM]: {every: 'day', log: 'confirm'}}},
  {id: 'bed', name: 'In bed on time', noun: 'Nights', schedule: {[FROM]: {every: 'day', log: 'next'}},
    sleep: {deadlines: {[FROM]: '24:00', '2027-05-10': '22:15'}, goals: {'2027-05-10': {to: '2027-06-08', nights: 20, hours: 8}}}},
  {id: 'call', name: 'One call', schedule: {[FROM]: {every: 'days', days: [1, 2, 3, 4, 5]}}},
  {id: 'run', name: 'Running', noun: 'Runs', schedule: {[FROM]: {every: 'week', times: 3}}},
  {id: 'cook', name: 'Cooking', noun: 'Dinners', schedule: {[FROM]: {every: 'week', times: 5}}},
]
const board = () => ({...JSON.parse(raw), tasks: [], habitlog: {}, habits: structuredClone(HABITS)})
const days = (from, to) => {
  const out = []
  for (let day = L.parseDay(from); L.isoDay(day) <= to; day = L.addDays(day, 1)) out.push(L.isoDay(day))
  return out
}
const log = (store, id, list, mark = true) => { for (const iso of [list].flat()) L.setMark(store, id, iso, mark) }
const clock = iso => L.clockOf(new Date(iso))
const habit = (store, id) => store.habits.find(h => h.id === id)
const WEEK = '2027-05-16' // Sunday to Saturday the 22nd
const SATURDAY = clock('2027-05-23T01:00:00Z') // 7 PM in Denver
const SUNDAY = clock('2027-05-23T15:00:00Z') // 9 AM
const driverFor = store => createMemoryDriver(JSON.stringify(store, null, 2) + '\n')
const saved = async driver => JSON.parse((await driver.get()).content)

test('a habit is daily until it has a schedule, and nonsense is daily too', () => {
  assert.deepEqual(L.ruleOn({id: 'x'}, '2027-05-05'), {every: 'day'})
  for (const bad of [null, 'daily', {every: 'week', times: 0}, {every: 'week', times: 9}, {every: 'days', days: []}, {every: 'days', days: 'MTW'}, {every: 'days', days: [8]}]) {
    assert.deepEqual(L.asRule(bad), {every: 'day'}, JSON.stringify(bad))
  }
  assert.deepEqual(L.asRule({every: 'days', days: [5, 1, 1, 3], log: 'next', extra: 1}), {every: 'days', days: [1, 3, 5], log: 'next'})
  assert.deepEqual([{every: 'day'}, {every: 'days', days: [1, 2, 3, 4, 5]}, {every: 'days', days: [0, 6]}, {every: 'week', times: 1}, {every: 'week', times: 4}].map(L.ruleLabel),
    ['Every day', 'Monday to Friday', 'Sun, Sat', '1 day a week', '4 days a week'])
})

test('a Saturday with its week kept has nothing left, though a plain count would say three', () => {
  const store = board()
  log(store, 'run', ['2027-05-17', '2027-05-19', '2027-05-20'])
  log(store, 'cook', days('2027-05-16', '2027-05-20'))
  log(store, 'call', days('2027-05-17', '2027-05-21'))
  log(store, 'bed', '2027-05-21')
  log(store, 'stretch', '2027-05-22')
  assert.equal(L.habitsToday(store, SATURDAY).left, 1)
  log(store, 'sweets', '2027-05-22')
  const today = L.habitsToday(store, SATURDAY)
  assert.equal(today.left, 0)
  assert.deepEqual(today.goals.map(g => [g.habit.id, g.kept, g.target, g.on]), [['run', 3, 3, false], ['cook', 5, 5, false]])
  assert.equal(store.habits.filter(h => h.id !== 'bed' && !store.habitlog['2027-05-22'].done[h.id]).length, 3)
  const recap = weekRecap(store, WEEK, SATURDAY).rows
  assert.deepEqual(recap.filter(r => r.weekly).map(r => [r.kept, r.short]), today.goals.map(g => [g.kept, g.short]), 'the board and the recap agree')
})

test('tonight’s bedtime waits for the morning, and either answer settles it', () => {
  const store = board()
  for (const id of ['stretch', 'sweets']) log(store, id, ['2027-05-22', '2027-05-23'])
  log(store, 'bed', '2027-05-21')
  assert.equal(L.habitsToday(store, SATURDAY).left, 0, 'Saturday evening does not ask about Saturday night')
  assert.equal(L.habitsToday(store, SUNDAY).left, 1, 'Sunday morning does')
  log(store, 'bed', '2027-05-22', false)
  assert.equal(L.habitsToday(store, SUNDAY).left, 0, 'a miss is an answer')
  L.setMark(store, 'bed', '2027-05-22', null)
  assert.equal(L.habitsToday(store, SUNDAY).left, 1, 'and it can go back to unknown')
  assert.equal(L.habitDay(store, habit(store, 'bed'), '2027-05-23', SUNDAY).open, false)
})

test('an evening runs until 4 AM in Denver, also when the clocks change', () => {
  const at = iso => Object.values(clock(iso))
  assert.deepEqual(at('2027-05-23T05:59:00Z'), ['2027-05-22', '2027-05-21'], '11:59 PM')
  assert.deepEqual(at('2027-05-23T06:00:00Z'), ['2027-05-23', '2027-05-21'], 'midnight belongs to the evening before')
  assert.deepEqual(at('2027-05-23T09:59:00Z'), ['2027-05-23', '2027-05-21'])
  assert.deepEqual(at('2027-05-23T10:00:00Z'), ['2027-05-23', '2027-05-22'], '4 AM')
  // Spring forward: 1:59 is followed by 3:00, and 4 AM comes an hour sooner. Then fall back, an hour later.
  assert.deepEqual(at('2027-03-14T09:00:00Z'), ['2027-03-14', '2027-03-12'])
  assert.deepEqual(at('2027-03-14T10:00:00Z'), ['2027-03-14', '2027-03-13'])
  assert.deepEqual(at('2027-11-07T10:59:00Z'), ['2027-11-07', '2027-11-05'])
  assert.deepEqual(at('2027-11-07T11:00:00Z'), ['2027-11-07', '2027-11-06'])
})

test('Sunday’s answer lands in the week before, and correcting it never adds a night', () => {
  const store = board()
  const nights = () => Object.entries(store.habitlog).filter(([, entry]) => 'bed' in entry.done).map(([iso, entry]) => [iso, entry.done.bed])
  for (const mark of [true, false, true]) {
    log(store, 'bed', SUNDAY.night, mark)
    assert.deepEqual(nights(), [['2027-05-22', mark]])
  }
  assert.equal(lastFullWeek(L.parseDay(SUNDAY.today)), WEEK)
  const bed = weekRecap(store, WEEK, SUNDAY).rows.find(r => r.habit.id === 'bed')
  assert.deepEqual([bed.kept, bed.target, bed.missed.length, bed.blank.length], [1, 7, 0, 6])
})

test('streaks pass over days off, and only the newest day may still be open', () => {
  const store = board()
  const count = (id, at) => L.streak(store, habit(store, id), at)
  log(store, 'call', [...days('2027-05-10', '2027-05-14'), ...days('2027-05-17', '2027-05-21')])
  assert.equal(count('call', SATURDAY), 10)
  assert.equal(count('call', clock('2027-05-24T18:00:00Z')), 10, 'Monday is not over')
  assert.equal(count('call', clock('2027-05-25T18:00:00Z')), 0, 'Monday was missed')
  log(store, 'call', '2027-05-22')
  assert.equal(count('call', SATURDAY), 10, 'a day off adds nothing')
  log(store, 'bed', days('2027-05-18', '2027-05-21'))
  assert.equal(count('bed', SUNDAY), 4, 'last night has no answer yet')
  log(store, 'bed', '2027-05-22', false)
  assert.equal(count('bed', SUNDAY), 0)
})

test('a new target starts on its day and leaves every earlier result alone', () => {
  const store = board()
  log(store, 'run', ['2027-05-10', '2027-05-12', '2027-05-14', '2027-05-17'])
  const run = habit(store, 'run')
  const result = week => { const {kept, target, short} = L.habitWeek(store, run, week, SUNDAY); return [kept, target, short] }
  const before = ['2027-05-02', '2027-05-09'].map(result)
  assert.deepEqual(before, [[0, 3, 3], [3, 3, 0]])
  run.schedule['2027-05-19'] = {every: 'week', times: 1} // a Wednesday, so that whole week counts by the new target
  assert.deepEqual(['2027-05-02', '2027-05-09'].map(result), before)
  assert.deepEqual(result(WEEK), [1, 1, 0])
  run.schedule['2027-05-24'] = {every: 'day'}
  assert.deepEqual(L.habitsToday(store, SUNDAY).due.some(d => d.habit.id === 'run'), false, 'not before its day')
  assert.equal(L.habitsToday(store, clock('2027-05-24T18:00:00Z')).due.some(d => d.habit.id === 'run'), true)
})

test('deadlines change on their day, and midnight is part of the evening', () => {
  const bed = habit(board(), 'bed')
  const by = iso => S.deadlineLabel(S.deadlineOn(bed, iso))
  assert.deepEqual(['2027-04-30', '2027-05-01', '2027-05-09', '2027-05-10', '2027-08-01'].map(by), ['', 'midnight', 'midnight', '10:15 PM', '10:15 PM'])
  assert.deepEqual(['20:00', '24:15', '25:00'].map(S.deadlineLabel), ['8 PM', '12:15 AM', '1 AM'])
})

test('the count toward the goal has two edges, and an answer the morning after still counts', () => {
  const store = board()
  const bed = habit(store, 'bed')
  const at = night => { const s = S.goalStats(store, bed, S.goalNow(bed, night), night); return [s.kept, s.missed, s.blank, s.elapsed, s.total, s.met] }
  log(store, 'bed', '2027-05-09')
  assert.deepEqual(at('2027-05-09'), [0, 0, 0, 0, 30, false], 'the night before it starts is left out')
  log(store, 'bed', '2027-05-10')
  assert.deepEqual(at('2027-05-10'), [1, 0, 0, 1, 30, false], 'the first night counts')
  log(store, 'bed', days('2027-05-11', '2027-05-28'))
  log(store, 'bed', days('2027-05-29', '2027-06-06'), false)
  log(store, 'bed', '2027-06-09')
  const after = clock('2027-06-09T14:00:00Z')
  assert.equal(after.night, '2027-06-08')
  assert.deepEqual(at(after.night), [19, 9, 2, 30, 30, false])
  log(store, 'bed', after.night)
  assert.deepEqual(at(after.night), [20, 9, 1, 30, 30, true], 'the last night, answered the next day')
  assert.equal(at('2027-07-20')[0], 20, 'and it stands')
})

test('a goal across the spring clock change has every night once', () => {
  const store = board()
  const bed = {...habit(store, 'bed'), sleep: {goals: {'2027-03-10': {to: '2027-03-18', nights: 5, hours: 8}}}}
  log(store, 'bed', days('2027-03-10', '2027-03-18'))
  const s = S.goalStats(store, bed, S.goalNow(bed, '2027-03-18'), '2027-03-18')
  assert.deepEqual([s.kept, s.elapsed, s.total], [9, 9, 9])
})

test('only confirmed misses side by side are two in a row', () => {
  const store = board()
  const bed = habit(store, 'bed')
  log(store, 'bed', ['2027-05-20', '2027-05-22'], false)
  assert.equal(S.missedInARow(store, bed, '2027-05-22'), 1, 'a blank between them')
  assert.deepEqual(S.secondMisses(store, bed, WEEK, '2027-05-22'), [])
  assert.deepEqual([S.tonight(store, SUNDAY).run, S.tonight(store, SUNDAY).deadline], [1, '10:15 PM'], 'one miss flags tonight')
  log(store, 'bed', '2027-05-21', true)
  assert.equal(S.missedInARow(store, bed, '2027-05-22'), 1)
  log(store, 'bed', '2027-05-21', false)
  assert.equal(S.tonight(store, SUNDAY).run, 3)
  assert.deepEqual(S.secondMisses(store, bed, WEEK, '2027-05-22'), ['2027-05-21', '2027-05-22'])
  L.setMark(store, 'bed', '2027-05-22', null)
  assert.equal(S.tonight(store, SUNDAY).run, 0, 'an unknown night is not a miss')
})

test('sleep is averaged over the nights that have hours', () => {
  assert.deepEqual(['7', '7.5', '7,25', '7:45', ' 8 ', '0', '25', '-1', '7h', '7:75', ''].map(S.parseHours), [7, 7.5, 7.25, 7.75, 8, 0, null, null, null, null, null])
  const store = board()
  S.setHours(store, '2027-05-09', 3)
  S.setHours(store, '2027-05-10', 7)
  S.setHours(store, '2027-05-12', 8.5)
  store.habitlog['2027-05-13'] = {date: '2027-05-13', done: {}, hours: 'eight'}
  const {sleep} = S.goalStats(store, habit(store, 'bed'), S.goalNow(habit(store, 'bed'), '2027-05-14'), '2027-05-14')
  assert.deepEqual([sleep.average, sleep.nights], [7.8, 2])
  S.setHours(store, '2027-05-10', null)
  assert.equal('hours' in store.habitlog['2027-05-10'], false)
})

test('the line to copy counts bedtime first, and blanks stay blank', () => {
  const store = board()
  log(store, 'bed', days(WEEK, '2027-05-20'))
  log(store, 'sweets', days(WEEK, '2027-05-21'))
  log(store, 'run', ['2027-05-17', '2027-05-19'])
  const recap = weekRecap(store, WEEK, SUNDAY)
  assert.equal(recapText(recap), 'Nights 5/7. No sweets 6/7. Runs 2. Dinners 0. Win ___. Fixing ___.')
  assert.equal(recapText(recap, {win: ' Finished\nthe draft! ', fix: 'If it rains, then I run inside'}), 'Nights 5/7. No sweets 6/7. Runs 2. Dinners 0. Win Finished the draft! Fixing If it rains, then I run inside.')
  assert.equal(recap.rows.find(r => r.habit.id === 'run').short, 1)
  for (const h of store.habits) delete h.noun
  assert.match(recapText(weekRecap(store, WEEK, SUNDAY)), /^In bed on time 5\/7\. Stretching 0\/7\..*One call 0\/5\. Running 2\. Cooking 0\. /, 'without any words, every habit is listed')
})

test('an old board loads as it was, and new fields survive saves and sync', async () => {
  const old = JSON.parse(raw)
  const loaded = L.fillStore(structuredClone(old))
  assert.deepEqual([loaded.habits, loaded.habitlog, loaded.weeklyReviews], [old.habits, old.habitlog, undefined])
  assert.equal(L.habitsToday(loaded, clock('2026-12-16T18:00:00Z')).due.length, old.habits.length, 'every habit is still daily')

  const start = board()
  const driver = driverFor(start)
  const {sha} = await driver.get()
  const edit = fn => { const copy = structuredClone(start); fn(copy); return copy }
  // Two devices fill in the same past evening, and one of them changes a schedule.
  await commitStore(driver, edit(s => { log(s, 'bed', '2027-05-14', false); S.setHours(s, '2027-05-14', 6.5) }), sha)
  await commitStore(driver, edit(s => {
    log(s, 'sweets', '2027-05-14')
    habit(s, 'run').schedule['2027-06-01'] = {every: 'week', times: 2}
    s.weeklyReviews = {'2027-05-09': {win: 'A good talk', fix: ''}}
  }), sha)
  const now = await saved(driver)
  assert.deepEqual(now.habitlog['2027-05-14'], {date: '2027-05-14', done: {bed: false, sweets: true}, hours: 6.5})
  assert.deepEqual(habit(now, 'run').schedule, {[FROM]: {every: 'week', times: 3}, '2027-06-01': {every: 'week', times: 2}})
  assert.equal(now.weeklyReviews['2027-05-09'].win, 'A good talk')
  assert.deepEqual(now.habits.map(h => h.id), HABITS.map(h => h.id))

  const clash = mergeStores(start, edit(s => log(s, 'bed', '2027-05-14')), edit(s => log(s, 'bed', '2027-05-14', false)))
  assert.deepEqual(clash.conflicts, ['habitlog.2027-05-14.done.bed'], 'two different answers are never mixed')
  assert.throws(() => L.assertStore({...start, weeklyReviews: []}), {code: 'invalid'})
})
