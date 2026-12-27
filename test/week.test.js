// Which week, what a saved plan changes, conflicts, retries and the briefing.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {assertWeeklyPlans, fillStore, linkCounts, openCounts, parseDay, quadrant, todayDenver} from '../lib/logic.js'
import {jsonEq, mergeStores} from '../lib/merge.js'
import {closing, opening} from '../lib/planning-cues.mjs'
import {commitStore, createMemoryDriver} from '../lib/store.js'
import * as W from '../lib/week.js'

const raw = readFileSync(new URL('./fixtures/store.json', import.meta.url), 'utf8')
const fixture = () => fillStore(JSON.parse(raw))
const sameStore = (a, b) => jsonEq({...a, updatedAt: ''}, {...b, updatedAt: ''})
const DAY = parseDay('2026-12-16') // a Wednesday
const WEEK = '2026-12-13'
const STAMP = '2026-12-16T18:00:00.000Z'
const driverFor = store => createMemoryDriver(JSON.stringify(store, null, 2) + '\n')

const draft = (store, changes = []) => ({
  week: WEEK, base: W.weekRecord(store, WEEK), stamp: STAMP, defer: {},
  rows: W.rowsFor([{id: 'role-a', name: 'Role A'}, {id: '', name: 'Brother'}, {id: 'role-b', name: 'Role B'}])
    .map((row, i) => ({...row, action: ['Finish the first 20 problems', 'Call Sam for twenty minutes', 'Send the practice schedule'][i], ...changes[i]})),
})
const planned = (changes, store = fixture()) => {
  const d = draft(store, changes)
  W.applyWeek(store, d)
  return {store, d, record: store.weeklyPlans[WEEK]}
}

test('a week is Sunday to Saturday in Denver, and the review is the week before', () => {
  const at = iso => W.planningWeek(todayDenver(new Date(iso)))
  assert.deepEqual(at('2026-12-27T06:59:00Z'), {week: '2026-12-20', review: '2026-12-13', reviewOpen: false}, 'late Saturday in Denver')
  assert.deepEqual(at('2026-12-27T07:00:00Z'), {week: '2026-12-27', review: '2026-12-20', reviewOpen: false}, 'Sunday begins')
  const next = iso => W.planningWeek(todayDenver(new Date(iso)), 1)
  assert.deepEqual(next('2026-12-27T06:59:00Z'), {week: '2026-12-27', review: '2026-12-20', reviewOpen: true}, 'Saturday night, planning ahead')
  assert.equal(W.weekLabel('2026-12-27'), 'Dec 27 – Jan 2')
  // Clocks change on 2027-03-14 and 2026-11-01.
  for (const [week, after] of [['2027-03-07', '2027-03-14'], ['2027-03-14', '2027-03-21'], ['2026-10-25', '2026-11-01'], ['2026-11-01', '2026-11-08']]) {
    assert.equal(W.shiftWeek(week, 1), after)
    assert.equal(W.shiftWeek(after, -1), week)
    assert.equal(W.weekDates(week).length, new Set(W.weekDates(week)).size)
  }
  assert.equal(at('2027-03-14T06:59:00Z').week, '2027-03-07')
  assert.equal(at('2027-03-14T07:00:00Z').week, '2027-03-14')
  assert.equal(at('2027-03-21T05:59:00Z').week, '2027-03-14', 'summer time ends the week an hour earlier in UTC')
  assert.equal(at('2027-03-21T06:00:00Z').week, '2027-03-21')
})

test('the look back uses only the week right before, in its original words', () => {
  const {store} = planned()
  assert.deepEqual(W.savedActions(store, WEEK), ['Finish the first 20 problems', 'Call Sam for twenty minutes', 'Send the practice schedule'])
  assert.deepEqual(W.savedActions(store, '2026-12-20'), [], 'a missed week is not filled from an older one')
  assert.match(opening(W.savedActions(store, '2026-12-20'))[2].before.join(' '), /Bring to mind what mattered most/)
  assert.deepEqual(W.savedActions(fixture(), WEEK), [], 'first use')

  store.tasks.find(t => t.id === 'call-sam-for-twenty-minutes').title = 'Something else'
  store.tasks = store.tasks.filter(t => t.id !== 'send-the-practice-schedule')
  store.roles.find(r => r.name === 'Brother').name = 'Sibling'
  assert.deepEqual(W.savedActions(store, WEEK), ['Finish the first 20 problems', 'Call Sam for twenty minutes', 'Send the practice schedule'])
  const [now] = W.plannedWeeks(store, DAY)
  assert.deepEqual(now.items.map(i => [i.role, i.roleNow, !!i.task]), [['Role A', 'Role A', true], ['Brother', 'Sibling', true], ['Role B', 'Role B', false]])
})

test('a plan makes one important task per role and one new role, and touches nothing else', () => {
  const before = fixture()
  const {store, record} = planned([{day: '2026-12-15', time: '16:00', ambition: 'Qualify for the program', horizon: 'year'}, {day: '2026-12-13', time: 'afternoon'}, {}])
  assert.deepEqual(record.items[0], {
    roleId: 'role-a', role: 'Role A', taskId: 'finish-the-first-20-problems', action: 'Finish the first 20 problems',
    day: '2026-12-15', time: '16:00', ambition: 'Qualify for the program', horizon: 'year',
  })
  assert.deepEqual(record.items.map(i => i.roleId), ['role-a', 'brother', 'role-b'], 'in the chosen order')
  assert.equal(record.savedAt, STAMP)
  assert.deepEqual(store.priorities, before.priorities)
  assert.deepEqual(store.roles, [...before.roles, {id: 'brother', name: 'Brother', items: []}], 'roles keep their items')
  assert.deepEqual(store.tasks.slice(0, before.tasks.length), before.tasks)
  const added = store.tasks.slice(before.tasks.length)
  assert.equal(added.length, 3, 'an ambition is never a second task')
  assert.deepEqual(Object.keys(added[0]).sort(), Object.keys(before.tasks[0]).sort())
  assert.ok(added.every(t => t.important && !t.due && !t.done && quadrant(t, DAY) === 2), 'a planned start is not a deadline')
  assert.equal(openCounts(store.tasks, DAY).open, openCounts(before.tasks, DAY).open + 3)
  assert.equal(linkCounts(store, {role: 'brother'}, DAY).open, 1)
  assert.doesNotThrow(() => assertWeeklyPlans(store))
})

test('roles must be three to five, named and distinct', () => {
  const names = list => W.checkRoles(list.map(name => ({id: '', name})))
  assert.match(names(['A', 'B']), /at least three/)
  assert.match(names(['A', 'B', 'C', 'D', 'E', 'F']), /no more than five/)
  assert.match(names(['A', 'a ', 'B']), /only be on the list once/)
  assert.match(names(['A', ' ', 'B']), /name/)
  for (const n of [3, 4, 5]) assert.equal(names(['A', 'B', 'C', 'D', 'E'].slice(0, n)), '')
  assert.throws(() => planned([{}, {action: ' '}]), {row: 1, field: 'action'})
})

test('an open task can be linked, and only agreed changes reach it', () => {
  const store = fixture()
  const original = structuredClone(store.tasks.find(t => t.id === 'draft-budget'))
  const kept = planned([{}, {taskId: 'draft-budget', action: 'Finish page one'}], structuredClone(store))
  assert.deepEqual(kept.store.tasks.find(t => t.id === 'draft-budget'), original)
  assert.equal(kept.store.tasks.length, store.tasks.length + 2)
  assert.equal(kept.record.items[1].action, 'Finish page one', 'the week keeps your words')

  const agreed = planned([{}, {taskId: 'sort-cables', action: 'Sort every cable', title: 'rename', takeRole: true, takeImportant: true}], structuredClone(store))
  const task = agreed.store.tasks.find(t => t.id === 'sort-cables')
  assert.deepEqual([task.title, task.role, task.important], ['Sort every cable', 'brother', true])

  const apart = planned([{}, {taskId: 'draft-budget', action: 'Finish page one', title: 'new'}], structuredClone(store))
  assert.deepEqual(apart.store.tasks.find(t => t.id === 'draft-budget'), original)
  assert.equal(apart.record.items[1].taskId, 'finish-page-one')

  assert.throws(() => planned([{taskId: 'draft-budget'}, {taskId: 'draft-budget'}]), {row: 1, field: 'link'}, 'one task, one role')
  assert.throws(() => planned([{taskId: 'gone'}]), {row: 0, field: 'link'})
  assert.throws(() => planned([{action: 'renew LIBRARY card'}]), {row: 0, field: 'repeat'}, 'asks before making a duplicate')
  assert.equal(planned([{action: 'Renew library card', repeat: true}]).record.items[0].taskId, 'renew-library-card-2')
  assert.throws(() => planned([{action: 'Same'}, {action: 'same '}]), {row: 1})
  assert.equal(W.similarTask(store, 'Draft the budget').id, 'draft-budget')
  assert.equal(W.similarTask(store, 'Draft the budget', ['draft-budget']), null)
  assert.equal(W.similarTask(store, 'Call Sam'), null)
})

test('dates move only for the tasks you picked', () => {
  const store = fixture()
  const d = {...draft(store), defer: {'confirm-room': '2026-12-22'}}
  W.applyWeek(store, d)
  assert.equal(store.tasks.find(t => t.id === 'confirm-room').due, '2026-12-22')
  assert.deepEqual(store.tasks.filter(t => t.id !== 'confirm-room').slice(0, 10), fixture().tasks.filter(t => t.id !== 'confirm-room'))
})

test('revising a week reuses its tasks and keeps the ones it lets go', () => {
  const {store} = planned()
  const record = W.weekRecord(store, WEEK)
  const rows = W.rowsFromRecord(store, record)
  const n = store.tasks.length
  const again = {week: WEEK, base: structuredClone(record), stamp: '2026-12-17T18:00:00.000Z', rows: [rows[2], rows[0], {...rows[1], title: 'new', action: 'Write to Sam'}]}
  assert.deepEqual(W.replacedItems(store, again).map(i => i.action), ['Call Sam for twenty minutes'])
  W.applyWeek(store, again)
  assert.equal(store.tasks.length, n + 1)
  assert.ok(store.tasks.some(t => t.id === 'call-sam-for-twenty-minutes'), 'taking a task off the week leaves it on the board')
  assert.deepEqual(W.weekRecord(store, WEEK).items.map(i => i.roleId), ['role-b', 'role-a', 'brother'], 'reordered')
  assert.equal(store.roles.filter(r => r.name === 'Brother').length, 1)

  const done = store.tasks.find(t => t.id === 'finish-the-first-20-problems')
  Object.assign(done, {done: true, doneOn: '2026-12-16', doneQuadrant: 2})
  const later = W.weekRecord(store, WEEK)
  assert.equal(W.checkWeek(store, {rows: W.rowsFromRecord(store, later), base: later}), null, 'a finished choice can stay')
  assert.equal(W.checkWeek(store, {rows: W.rowsFromRecord(store, later), base: null}).field, 'link')
})

test('a retry after a lost answer adds nothing twice', async () => {
  const driver = driverFor(fixture())
  const {sha} = await driver.get()
  const mine = fixture()
  const d = draft(mine)
  W.applyWeek(mine, d)
  const first = await commitStore(driver, mine, sha) // saved, but pretend the answer never arrived

  const undone = fixture()
  W.applyWeek(undone, d)
  const second = await commitStore(driver, undone, sha)
  assert.ok(sameStore(second.store, first.store), 'the same save is recognised')

  // The wording changed before the retry, so the saved copy comes back and the draft finds its own work in it.
  d.rows[1].action = 'Call Sam tonight'
  const changed = fixture()
  W.applyWeek(changed, d)
  const conflict = await commitStore(driver, changed, sha).catch(err => err)
  assert.equal(conflict.code, 'conflict')
  const reloaded = conflict.store
  assert.equal(W.weekRecord(reloaded, WEEK).savedAt, d.stamp, 'recognised as this draft')
  W.applyWeek(reloaded, d)
  const third = await commitStore(driver, reloaded, conflict.sha)
  assert.equal(third.store.tasks.length, fixture().tasks.length + 3)
  assert.equal(third.store.roles.length, fixture().roles.length + 1)
  assert.ok(third.store.tasks.some(t => t.title === 'Call Sam tonight'))
  assert.ok(!third.store.tasks.some(t => t.title === 'Call Sam for twenty minutes'))
})

test('two versions of one week conflict, other edits merge, and older clients cannot erase history', async () => {
  const start = fixture()
  const driver = driverFor(start)
  const {sha} = await driver.get()

  const theirs = structuredClone(start)
  theirs.tasks[0].title = 'Renew it today'
  theirs.ideas.push({id: 'idea-9', text: 'Hello'})
  await commitStore(driver, theirs, sha)
  const {store: mine} = planned([], structuredClone(start))
  const merged = await commitStore(driver, mine, sha)
  assert.equal(merged.store.tasks[0].title, 'Renew it today')
  assert.equal(merged.store.ideas.at(-1).id, 'idea-9')
  assert.equal(merged.store.weeklyPlans[WEEK].items.length, 3)

  const {store: other} = planned([{action: 'Something different'}], structuredClone(start))
  other.weeklyPlans[WEEK].savedAt = '2026-12-16T19:00:00.000Z'
  const clash = await commitStore(driver, other, sha).catch(err => err)
  assert.deepEqual([clash.code, clash.conflicts], ['conflict', [`weeklyPlans.${WEEK}`]], 'never half of each')

  const nextWeek = structuredClone(merged.store)
  nextWeek.weeklyPlans['2026-12-20'] = {...structuredClone(merged.store.weeklyPlans[WEEK]), savedAt: '2026-12-16T20:00:00.000Z'}
  assert.deepEqual(mergeStores(merged.store, nextWeek, merged.store).conflicts, [])

  const old = structuredClone(merged.store)
  delete old.weeklyPlans // a page opened before this feature existed
  old.mission = 'Edited in an old tab'
  const after = await commitStore(driver, old, merged.sha)
  assert.deepEqual(after.store.weeklyPlans, merged.store.weeklyPlans)
  const emptied = {...structuredClone(after.store), weeklyPlans: {}}
  assert.deepEqual((await commitStore(driver, emptied, after.sha)).store.weeklyPlans, merged.store.weeklyPlans)
})

test('the server refuses a week that is not a plan', async () => {
  for (const spoil of [
    s => { s.weeklyPlans = [] },
    s => { s.weeklyPlans[WEEK].items.pop() },
    s => { s.weeklyPlans[WEEK].items[1].action = ' ' },
    s => { s.weeklyPlans[WEEK].items[1].taskId = s.weeklyPlans[WEEK].items[0].taskId },
    s => { s.weeklyPlans['2026-12-14'] = s.weeklyPlans[WEEK] }, // a Monday
    s => { s.weeklyPlans.notes = {} },
  ]) {
    const driver = driverFor(fixture())
    const {store} = planned()
    spoil(store)
    await assert.rejects(commitStore(driver, store, (await driver.get()).sha), {code: 'invalid'})
  }
  assert.equal('weeklyPlans' in fixture(), false, 'optional until the first plan')
})

test('the briefing reads real choices, near dates and linked goals, and nothing more', () => {
  const {store} = planned([{day: '2026-12-15', time: '16:00'}, {day: '2026-12-13', time: 'afternoon'}, {taskId: 'draft-budget', action: 'Send the budget'}])
  store.quarterlyGoals[0].goals.push({id: 'q9', text: 'Host a reunion', role: 'brother'})
  const said = W.briefing(store, WEEK, DAY)
  assert.deepEqual(said.commitments.map(c => c.when), ['Tuesday at 4 PM', 'Sunday afternoon', ''])
  assert.deepEqual(said.tasks, ['Confirm the meeting room. It’s due Wednesday, December 16.', 'Pack the travel bag. It’s due Friday, December 18.'].map((_, i) => said.tasks[i]))
  assert.equal(said.tasks.length, 2)
  assert.ok(said.tasks.every(t => /It’s due \w+, December 1[6-9]\.$/.test(t)), said.tasks.join())
  assert.deepEqual(said.goals, ['Host a reunion.', 'Walk 500 miles.'], 'linked quarterly goals first, then linked yearly goals')

  const spoken = closing(said)[0].before.join(' ')
  assert.doesNotMatch(spoken, /undefined|null|\[|\{|role-a|\.\.|2026-/)
  assert.match(spoken, /Role A\. Tuesday at 4 PM\. Finish the first 20 problems/)

  const bare = planned([], fillStore({...fixture(), tasks: [], quarterlyGoals: [], goals: {}}))
  const quiet = W.briefing(bare.store, WEEK, DAY)
  assert.deepEqual([quiet.tasks, quiet.goals], [[], []])
  assert.doesNotMatch(closing(quiet)[0].before.join(' '), /heads-up|goal/)
})

test('the board lists this week first and later weeks under their own dates', () => {
  const {store} = planned()
  store.weeklyPlans['2026-12-20'] = structuredClone(store.weeklyPlans[WEEK])
  store.weeklyPlans['2026-12-06'] = structuredClone(store.weeklyPlans[WEEK])
  assert.deepEqual(W.plannedWeeks(store, DAY).map(w => [w.label, w.current]), [['Dec 13 – Dec 19', true], ['Dec 20 – Dec 26', false]])
  assert.deepEqual([W.whenLabel({day: '2026-12-15', time: '16:00'}), W.whenLabel({day: '2026-12-15', time: 'morning'}), W.whenLabel({day: '2026-12-15'}), W.whenLabel({})],
    ['Tue 4:00 PM', 'Tue morning', 'Tue', ''])
})
