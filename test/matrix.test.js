import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import * as L from '../lib/logic.js'
import {LENGTHS, currentPlan, planPeriod, primingScript, scriptMinutes} from '../lib/plan.js'
import {mergeStores} from '../lib/merge.js'
import {commitStore, createMemoryDriver} from '../lib/store.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const raw = read('./fixtures/store.json')
const fixture = () => JSON.parse(raw)
const DAY = L.parseDay('2026-12-16') // the fixture's reference day, a Wednesday
const NOW = new Date('2026-12-16T18:00:00Z')

const driverFor = store => createMemoryDriver(JSON.stringify(store, null, 2) + '\n')
const saved = async driver => JSON.parse((await driver.get()).content)
const edit = (store, fn) => {
  const copy = structuredClone(store)
  fn(copy)
  return copy
}
const task = (id, x = {}) => ({id, title: id, due: '', important: true, area: 'other', done: false, ...x})
const quote = id => ({id, title: id, caption: '', tag: '', imageUrl: '', kind: 'quote', createdAt: ''})

test('the fixture has the current schema', () => {
  assert.equal(fixture().schema, 'goals-daily-matrix/1')
  assert.doesNotThrow(() => L.assertStore(fixture()))
})

test('the day follows America/Denver', () => {
  assert.equal(L.denverISODate(new Date('2026-12-01T06:30:00Z')), '2026-11-30')
  assert.equal(L.denverISODate(new Date('2026-12-01T07:00:00Z')), '2026-12-01')
  assert.equal(L.isoDay(L.todayDenver(new Date('2026-12-01T06:30:00Z'))), '2026-11-30')
  assert.equal(L.msUntilNextDenverDay(new Date('2026-12-01T06:59:00Z')), 61_500)
  // Clocks change on 2027-03-14, so that Denver day is 23 hours long.
  assert.equal(L.msUntilNextDenverDay(new Date('2027-03-14T07:00:00Z')), 23 * 3_600_000 + 1500)
})

test('tasks land in the right quadrant', () => {
  const buckets = {1: [], 2: [], 3: [], 4: []}
  for (const t of fixture().tasks) if (L.visible(t, DAY)) buckets[L.quadrant(t, DAY)].push(t.id)
  assert.deepEqual(buckets, {
    1: ['renew-library-card', 'confirm-room', 'pack-bag', 'water-plants'],
    2: ['draft-budget', 'plan-hike', 'read-manual'],
    3: ['return-parcel'],
    4: ['sort-cables'],
  })
  assert.deepEqual(L.openCounts(fixture().tasks, DAY), {doNow: 3, open: 8, buckets: {1: 3, 2: 3, 3: 1, 4: 1}})
  assert.equal(L.urgent({due: ''}, DAY), false)
  assert.equal(L.urgent({}, DAY), false)
})

test('due labels', () => {
  const label = due => L.dueLabel(due, DAY)
  assert.deepEqual(['2026-12-13', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-22', '2026-12-23', '2027-01-02', ''].map(label),
    ['3d overdue', 'Today', 'Tomorrow', 'Fri', 'Tue', 'Dec 23', 'Jan 2', ''])
})

test('six-week chart', () => {
  const store = fixture()
  assert.deepEqual(L.trendWeeks(DAY), ['2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13'])
  assert.deepEqual(L.weekShare(store, '2026-11-08'), {n: 0, q2: 0, pct: null})
  assert.deepEqual(L.weekShare(store, '2026-11-29'), {n: 5, q2: 3, pct: 0.6})
  assert.deepEqual(L.weekShare(store, '2026-12-06'), {n: 4, q2: 2, pct: 0.5}, 'one record is fewer than the saved total')
  store.q2History[2].finished = 1
  assert.deepEqual(L.weekShare(store, '2026-12-06'), {n: 1, q2: 1, pct: 1}, 'complete records win over the total')
  const week = L.weekShare(store, '2026-12-13')
  assert.deepEqual([week.n, week.q2], [3, 1], 'a task in both lists counts once')
  assert.equal(L.q2Label(week), 'From Schedule this week: 33%, aiming for 65%')
  assert.equal(L.q2Label({pct: null}), 'From Schedule this week: nothing finished yet')
})

test('habit streaks and linked activity', () => {
  const store = fixture()
  const [reading, stretching] = store.habits
  const at = day => ({today: L.isoDay(day), night: L.isoDay(L.addDays(day, -1))})
  assert.equal(L.streak(store, reading, at(DAY)), 21, 'an unchecked today keeps the streak')
  assert.equal(L.streak(store, stretching, at(DAY)), 3)
  assert.equal(L.streak(store, reading, at(L.addDays(DAY, 1))), 0, 'a missed day ends it')
  assert.deepEqual(L.linkCounts(store, {role: 'role-a'}, DAY), {habits: 1, checkins: 3, done: 0, open: 2, goals: 1})
  assert.deepEqual(L.linkCounts(store, {priority: 'Priority 2'}, DAY), {habits: 0, checkins: 0, done: 1, open: 1, goals: 1})
  assert.equal(L.linkText(L.linkCounts(store, {role: 'role-a'}, DAY)).text, '1 goal · 3 habit check-ins · 2 open')
  assert.deepEqual(L.linkText(L.linkCounts(store, {role: 'role-c'}, DAY)), {text: 'Nothing linked yet', cold: true})
  assert.deepEqual(L.linkText(L.linkCounts(store, {area: 'relational'}, DAY)), {text: 'Quiet this week · 2 goals', cold: true})
})

test('Individual is a life area and is filled in when missing', () => {
  assert.ok(L.AREAS.some(a => a.key === 'individual'))
  const store = fixture()
  delete store.goals.individual
  assert.deepEqual(L.ensureGoals(store).goals.individual, {y1: [], y5: [], y30: []})
  store.goals.physical = ['Old flat goal']
  assert.deepEqual(L.goalsOf(store, 'physical').y1, [{text: 'Old flat goal'}])
})

test('merge keeps edits to different fields and reports the same field', () => {
  const base = fixture()
  const ours = edit(base, s => { s.tasks[0].title = 'Ours'; s.mission = 'New mission' })
  const theirs = edit(base, s => { s.tasks[0].area = 'physical'; s.tasks.push(task('added')) })
  const {store, conflicts} = mergeStores(base, ours, theirs)
  assert.deepEqual(conflicts, [])
  assert.equal(store.mission, 'New mission')
  assert.equal(store.tasks[0].title, 'Ours')
  assert.equal(store.tasks[0].area, 'physical')
  assert.equal(store.tasks.at(-1).id, 'added')

  const clash = mergeStores(base, ours, edit(base, s => { s.tasks[0].title = 'Theirs' }))
  assert.deepEqual(clash.conflicts, ['tasks.renew-library-card.title'])
})

test('merge deletions win only over untouched items', () => {
  const base = fixture()
  const ours = edit(base, s => { s.tasks.shift() })
  const quiet = mergeStores(base, ours, edit(base, s => { s.mission = 'x' }))
  assert.deepEqual(quiet.conflicts, [])
  assert.ok(!quiet.store.tasks.some(t => t.id === 'renew-library-card'))
  const loud = mergeStores(base, ours, edit(base, s => { s.tasks[0].title = 'Changed'; s.tasks[1].title = 'y' }))
  assert.deepEqual(loud.conflicts, ['tasks.renew-library-card'])
})

test('a stale save merges, and a same-field conflict is not written', async () => {
  const driver = driverFor(fixture())
  const {sha} = await driver.get()
  const base = fixture()
  await commitStore(driver, edit(base, s => { s.mission = 'First' }), sha, NOW)
  await commitStore(driver, edit(base, s => { s.priorities.push('Priority 4') }), sha, NOW)
  assert.equal((await saved(driver)).mission, 'First')
  assert.equal((await saved(driver)).priorities.length, 4)

  const before = await driver.get()
  await assert.rejects(commitStore(driver, edit(base, s => { s.mission = 'Second' }), sha, NOW), err => {
    assert.equal(err.code, 'conflict')
    assert.deepEqual(err.conflicts, ['mission'])
    assert.equal(err.store.mission, 'First')
    assert.equal(err.sha, before.sha)
    return true
  })
  assert.equal((await driver.get()).sha, before.sha)
  await assert.rejects(commitStore(driver, base, 'f'.repeat(40), NOW), err => err.conflicts[0] === 'base')
})

test('a racing write is retried and merged', async () => {
  const driver = driverFor(fixture())
  const {sha} = await driver.get()
  let raced = false
  const racing = {...driver, async put(content, at) {
    if (!raced) {
      raced = true
      await driver.put(L.stringifyStore(edit(fixture(), s => { s.context = 'Raced' })), at)
    }
    return driver.put(content, at)
  }}
  await commitStore(racing, edit(fixture(), s => { s.mission = 'Mine' }), sha, NOW)
  assert.equal((await saved(driver)).context, 'Raced')
  assert.equal((await saved(driver)).mission, 'Mine')
})

test('protected fields survive a save that leaves them out', async () => {
  const driver = driverFor(fixture())
  const {sha} = await driver.get()
  await commitStore(driver, edit(fixture(), s => { s.mission = 'Moved on' }), sha, NOW)
  await commitStore(driver, edit(fixture(), s => { L.PROTECTED_KEYS.forEach(k => delete s[k]) }), sha, NOW)
  assert.deepEqual((await saved(driver)).q2History, fixture().q2History)
  assert.equal((await saved(driver)).context, 'Sample owner')
})

test('horizon names', () => {
  assert.deepEqual(L.HZ.map(z => z.k), ['y1', 'y5', 'y30'])
  assert.deepEqual(L.HZ.map(z => z.name), ['2027 Goal', '5 years', '30-year vision'])
  for (const file of ['../public/index.html', '../public/app.js']) assert.doesNotMatch(read(file), /1 year/i)
})

test('the quarterly heading rolls over in Denver', () => {
  const at = iso => L.quarterlyHeading(new Date(iso))
  assert.equal(at('2026-08-01T12:00:00Z'), 'Goals for Q1 2027')
  assert.equal(at('2027-03-31T12:00:00Z'), 'Goals for Q1 2027')
  assert.equal(at('2027-04-01T05:59:00Z'), 'Goals for Q1 2027')
  assert.equal(at('2027-04-01T06:00:00Z'), 'Goals for Q2 2027')
  assert.equal(at('2027-07-01T06:00:00Z'), 'Goals for Q3 2027')
  assert.equal(at('2027-10-01T06:00:00Z'), 'Goals for Q4 2027')
  assert.equal(at('2028-01-01T06:59:00Z'), 'Goals for Q4 2027')
  assert.equal(at('2028-01-01T07:00:00Z'), 'Goals for Q1 2028')
})

for (const [key, item] of [
  ['quarterlyGoals', id => ({id, name: id, goals: []})],
  ['ideas', id => ({id, text: id})],
  ['bucketList', id => ({id, text: id, note: '', done: false, doneOn: null})],
  ['plans', id => ({id, horizon: 'week', start: '2026-12-13', end: '2026-12-19', wins: []})],
]) {
  test(`${key}: merges both sides, saves, and survives a save that omits it`, async () => {
    const base = {...fixture(), [key]: []}
    const merged = mergeStores(base, edit(base, s => s[key].push(item('ours'))), edit(base, s => s[key].push(item('theirs'))))
    assert.deepEqual(merged.conflicts, [])
    assert.deepEqual(merged.store[key].map(x => x.id), ['theirs', 'ours'])

    const driver = driverFor(base)
    const first = await commitStore(driver, edit(base, s => s[key].push(item('kept'))), (await driver.get()).sha, NOW)
    await commitStore(driver, edit(first.store, s => { delete s[key]; s.mission = 'Later' }), first.sha, NOW)
    assert.deepEqual((await saved(driver))[key].map(x => x.id), ['kept'])
    assert.equal((await saved(driver)).mission, 'Later')
  })
}

test('missing lists load empty and sections are tidied', () => {
  const store = fixture()
  for (const key of L.LIST_KEYS) delete store[key]
  L.ensureLists(store)
  for (const key of L.LIST_KEYS) assert.deepEqual(store[key], [])
  store.quarterlyGoals = [{name: ' ', goals: ['Text', null, {text: ''}]}, 'junk']
  assert.deepEqual(L.ensureQuarterlyGoals(store).quarterlyGoals, [{id: 'quarter-1', name: 'Untitled', goals: [{text: 'Text'}]}])
})

test('Individual goals are saved and kept when a later save omits the area', async () => {
  const base = edit(fixture(), s => { delete s.goals.individual })
  const driver = driverFor(base)
  const first = await commitStore(driver, edit(base, s => { s.goals.individual = {y1: [{text: 'Learn chess'}], y5: [], y30: []} }), (await driver.get()).sha, NOW)
  await commitStore(driver, edit(first.store, s => { delete s.goals.individual }), first.sha, NOW)
  assert.equal((await saved(driver)).goals.individual.y1[0].text, 'Learn chess')
})

test('a habit check merges onto a newer task edit', async () => {
  const driver = driverFor(fixture())
  const {sha} = await driver.get()
  await commitStore(driver, edit(fixture(), s => { s.tasks[0].title = 'Newer' }), sha, NOW)
  await commitStore(driver, edit(fixture(), s => { s.habitlog['2026-12-16'].done.reading = true }), sha, NOW)
  const store = await saved(driver)
  assert.equal(store.tasks[0].title, 'Newer')
  assert.equal(store.habitlog['2026-12-16'].done.reading, true)
})

test('a mission and vision board saved by an older version are left exactly as they were', async () => {
  const tiles = [{...quote('mine'), kind: 'image', imageUrl: 'https://example.com/a.png'}]
  const driver = driverFor({...fixture(), mission: 'Kept', visionBoard: tiles})
  const {sha} = await driver.get()
  await commitStore(driver, edit(L.fillStore(await saved(driver)), s => { s.tasks[0].title = 'Newer' }), sha, NOW)
  const store = await saved(driver)
  assert.deepEqual([store.tasks[0].title, store.mission, store.visionBoard], ['Newer', 'Kept', tiles])
  assert.equal('visionBoard' in L.fillStore(fixture()), false, 'and a board without one never gets one')
})

test('the next move: clear Do now, then the week, and plan a week when there is none', () => {
  const task = (id, due = '', more = {}) => ({id, title: id, due, done: false, important: true, ...more})
  const week = (key, ...ids) => ({[key]: {savedAt: 'x', items: ids.map(taskId => ({taskId}))}})
  const move = (tasks, weeklyPlans) => { const {to, text} = L.nextMove({tasks, weeklyPlans}, DAY); return [to, text] }
  const [urgent, later] = [task('urgent', '2026-12-16'), task('later')]
  const finished = {...later, done: true, doneOn: '2026-12-16', doneQuadrant: 2}
  const planned = week('2026-12-13', 'later')

  assert.deepEqual(move([urgent, later]), [1, 'Clear Do now, then plan your week.'], 'a busy day still says the week is not planned')
  assert.deepEqual(move([later]), ['plan', 'Do now is clear. Plan your week.'])
  assert.deepEqual(move([]), ['plan', 'Do now is clear. Plan your week.'])
  assert.deepEqual(move([later], week('2026-12-06', 'later')), ['plan', 'Do now is clear. Plan your week.'], 'last week does not count')
  assert.deepEqual(move([urgent, later], planned), [1, 'Clear Do now, then work on your week.'])
  assert.deepEqual(move([later], planned), ['week', 'Do now is clear. Work on your week.'])
  assert.deepEqual(move([finished, task('other')], planned), [2, 'Do now is clear. Pick one from Schedule.'])
  assert.deepEqual(move([later], week('2026-12-20', 'later')), [2, 'Do now is clear. Pick one from Schedule.'], 'only next week is planned')
  assert.deepEqual(move([urgent, finished], planned), [1, 'Clear Do now, then you’re done.'])
  assert.deepEqual(move([finished], planned), ['', 'All clear. Enjoy the day.'])
})

test('a store over the size limit is refused', async () => {
  const driver = driverFor(fixture())
  const {sha} = await driver.get()
  await assert.rejects(commitStore(driver, {...fixture(), mission: 'x'.repeat(L.STORE_JSON_MAX)}, sha, NOW), {code: 'too_large'})
})

test('planning picks the period worth planning', () => {
  const at = (horizon, iso) => {
    const {start, end, name, label} = planPeriod(horizon, L.parseDay(iso))
    return [start, end, name, label]
  }
  assert.deepEqual(at('month', '2027-02-10'), ['2027-02-01', '2027-02-28', 'This month', 'February 2027'])
  assert.deepEqual(at('month', '2026-12-27'), ['2027-01-01', '2027-01-31', 'Next month', 'January 2027'])
  assert.deepEqual(at('quarter', '2027-05-01'), ['2027-04-01', '2027-06-30', 'This quarter', 'Q2 2027'])
  assert.deepEqual(at('year', '2026-12-27'), ['2027-01-01', '2027-12-31', 'Next year', '2027'])
  assert.deepEqual(at('year', '2027-06-01'), ['2027-01-01', '2027-12-31', 'This year', '2027'])
})

test('the plan in view is the shortest one running, else the next to start', () => {
  const plan = (id, horizon, start, end, createdAt = '1') => ({id, horizon, start, end, createdAt})
  const plans = [plan('y', 'year', '2027-01-01', '2027-12-31'), plan('m', 'month', '2027-01-01', '2027-01-31'), plan('m2', 'month', '2027-01-01', '2027-01-31', '2')]
  assert.equal(currentPlan(plans, '2027-01-05').id, 'm2', 'the newest of two')
  assert.equal(currentPlan(plans, '2027-02-10').id, 'y')
  assert.equal(currentPlan(plans, '2026-12-30').id, 'm2')
  assert.equal(currentPlan(plans, '2028-01-01'), null)
})

test('the priming follows the worksheet and uses your own words', () => {
  const mine = {identity: ['a finisher', 'I keep promises'], grateful: ['The lake'], people: ['Mom'], wins: ['I ran it', 'I built it', 'I called them'], end: 'Friday'}
  const script = primingScript(mine)
  assert.deepEqual([...new Set(script.map(l => l.phase))], ['Arrive', 'Remember', 'Gratitude', 'Prayer', 'Victory', 'Return'])
  const words = script.map(l => l.text)
  for (const text of ['I am a finisher', 'I keep promises', 'The lake', 'Mom', 'It is Friday.', 'I ran it', 'I built it', 'I called them']) assert.ok(words.includes(text), text)
  assert.equal(script.filter(l => l.kind === 'celebrate').length, 3)
  assert.ok(script.every((l, i) => l.hold > 0 && l.light >= (script[i - 1]?.light ?? 0)), 'the sun only rises')
  const [short, full, deep] = Object.keys(LENGTHS).map(length => scriptMinutes(primingScript({...mine, length})))
  assert.ok(short < full && full < deep, `${short} ${full} ${deep}`)
  assert.ok(primingScript().every(l => l.text), 'it still works when every answer is blank')
})
