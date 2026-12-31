// The iPhone widget: the report, its keys, and the routes. Fictional data only.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {signSession} from '../lib/auth.js'
import {StoreError, createGitHubDriver} from '../lib/github.js'
import {clockOf, habitsToday, setMark} from '../lib/logic.js'
import {createMemoryDriver, gitBlobSha} from '../lib/store.js'
import {KEY, KEY_DAYS} from '../lib/widget-keys.js'
import {clip, personalReport, problems} from '../lib/widget.js'
import {createServer} from '../server.js'

const raw = await readFile(new URL('./fixtures/store.json', import.meta.url), 'utf8')
const PASSWORD = 'correct horse battery'
const SECRET = 'test-secret'
const NOW = new Date('2026-12-31T18:00:00.000Z') // 11 am in Denver, a Thursday

const base = {schema: 'goals-daily-matrix/1', goals: {}, habitlog: {}, tasks: [], habits: []}
const task = (id, o = {}) => ({id, title: `Task ${id}`, due: '', important: true, done: false, ...o})
const report = (store, at = NOW) => {
  const out = personalReport({...base, ...store}, at)
  assert.deepEqual(problems(out), [])
  return out
}
const titles = r => r.tasks.map(t => t.title)

/* ---------- the report ---------- */

test("the brief's example shape, from a store", () => {
  const r = report({
    tasks: [task('a', {title: 'Prepare the demo'})], habits: [{id: 'reading', name: 'Read'}],
    habitlog: {'2026-12-31': {date: '2026-12-31', done: {reading: true}}},
  })
  assert.deepEqual({...r, tasks: r.tasks.map(({id, ...t}) => t), habits: r.habits.map(({id, ...h}) => h)}, {
    v: 1, feed: 'personal', day: '2026-12-31', asOf: '2026-12-31T18:00:00.000Z',
    tasks: [{title: 'Prepare the demo', done: false}], habits: [{title: 'Read', done: true}],
  })
  assert.deepEqual(problems({
    v: 1, feed: 'personal', day: '2026-12-31', asOf: '2026-12-31T18:00:00.000Z',
    tasks: [{id: 'task_31', title: 'Prepare the demo', done: false}], habits: [{id: 'habit_2', title: 'Read', done: true}],
  }), [], 'and the example itself is accepted')
})

test('tasks: open only, by quadrant, then due date, no date last, then the order on the board; three at most', () => {
  const tasks = [
    task('q4', {important: false}), task('q2 none'), task('q2 later', {due: '2027-02-01'}), task('q2 soon', {due: '2027-01-10'}),
    task('q3', {important: false, due: '2026-12-31'}), task('q1 today', {due: '2026-12-31'}), task('q1 overdue', {due: '2026-12-01'}),
    task('done today', {due: '2026-12-01', done: true, doneOn: '2026-12-31'}), task('done before', {done: true, doneOn: '2026-12-01'}),
  ]
  const order = []
  let left = tasks
  while (left.some(t => !t.done)) { // take the first three, finish them, read again
    const now = titles(report({tasks: left}))
    order.push(...now)
    left = left.filter(t => !now.includes(t.title))
  }
  assert.deepEqual(order.map(t => t.slice(5)), ['q1 overdue', 'q1 today', 'q2 soon', 'q2 later', 'q2 none', 'q3', 'q4'])
  assert.deepEqual(titles(report({tasks: [task('b'), task('a')]})), ['Task b', 'Task a'])
})

test('habits: unanswered first, then kept, each in display order; three at most, for today in Denver only', () => {
  const habits = ['one', 'two', 'three', 'four'].map(id => ({id, name: id}))
  const habitlog = {'2026-12-30': {done: {one: true}}, '2026-12-31': {done: {two: true, four: true}}, '2027-01-01': {done: {three: true}}}
  const at = when => report({habits, habitlog}, new Date(when)).habits.map(h => [h.title, h.done])
  assert.deepEqual(at('2026-12-31T18:00:00Z'), [['one', false], ['three', false], ['two', true]])
  assert.deepEqual(at('2027-01-01T06:59:59Z'), [['one', false], ['three', false], ['two', true]], "still New Year's Eve in Denver")
  assert.deepEqual(at('2027-01-01T07:00:00Z'), [['one', false], ['two', false], ['four', false]])
})

// Made-up habits on schedules. May 22, 2027 is a Saturday. Denver is six hours behind UTC in May.
const FROM = '2027-05-01'
const READ = {id: 'read', name: 'Read'}
const SWEETS = {id: 'sweets', name: 'No sweets', schedule: {[FROM]: {every: 'day', log: 'confirm'}}}
const BED = {id: 'bed', name: 'Bedtime', noun: 'Nights', schedule: {[FROM]: {every: 'day', log: 'next'}}, sleep: {deadlines: {[FROM]: '22:15'}, goals: {}}}
const CALL = {id: 'call', name: 'One call', schedule: {[FROM]: {every: 'days', days: [1, 2, 3, 4, 5]}}}
const RUN = {id: 'run', name: 'Run', schedule: {[FROM]: {every: 'week', times: 2}}}
const FRIDAY = new Date('2027-05-21T18:00:00Z')
const SATURDAY = new Date('2027-05-23T01:00:00Z') // 7 pm
const SUNDAY = new Date('2027-05-23T15:00:00Z') // 9 am
const marked = (habits, marks = {}) => {
  const store = {habits, habitlog: {}}
  for (const [day, done] of Object.entries(marks)) for (const [id, mark] of Object.entries(done)) setMark(store, id, day, mark)
  return store
}
const shown = (store, at) => report(store, at).habits.map(h => [h.title, h.done])

test('weekends: a weekday habit is there on Friday and gone on Saturday and Sunday, even if someone checked it', () => {
  const store = marked([CALL, READ], {'2027-05-22': {call: true}})
  assert.deepEqual(shown(store, FRIDAY), [['One call', false], ['Read', false]])
  assert.deepEqual(shown(store, SATURDAY), [['Read', false]])
  assert.deepEqual(shown(store, SUNDAY), [['Read', false]])
  assert.deepEqual(shown(marked([CALL]), SATURDAY), [], 'nothing due is an honest empty list')
})

test('weekly goals never show: not begun, kept today, or complete', () => {
  for (const marks of [{}, {'2027-05-22': {run: true}}, {'2027-05-17': {run: true}, '2027-05-19': {run: true}}]) {
    assert.deepEqual(shown(marked([RUN, READ], marks), SATURDAY), [['Read', false]])
  }
})

test('a finished Saturday shows nothing waiting, as the board does', () => {
  const store = marked([BED, CALL, RUN, READ, SWEETS], {'2027-05-21': {bed: true}, '2027-05-22': {read: true, sweets: true}, '2027-05-17': {run: true}, '2027-05-19': {run: true}})
  assert.equal(habitsToday(store, clockOf(SATURDAY)).left, 0)
  assert.deepEqual(shown(store, SATURDAY), [['Bedtime', true], ['Read', true], ['No sweets', true]])
})

test('what still needs an answer is chosen before the three are cut', () => {
  const habits = ['a', 'b', 'c', 'd', 'e'].map(id => ({id, name: id}))
  const today = done => marked(habits, {'2027-05-22': done})
  assert.deepEqual(shown(today({a: true, b: true, c: true}), SATURDAY), [['d', false], ['e', false], ['a', true]])
  assert.deepEqual(shown(today({a: true}), SATURDAY), [['b', false], ['c', false], ['d', false]])
  assert.deepEqual(shown(today({a: true, b: true, c: true, d: true, e: true}), SATURDAY), [['a', true], ['b', true], ['c', true]])
})

test('a confirmed miss is neither waiting nor kept, and takes nobody’s place', () => {
  const store = marked([SWEETS, BED, READ, {id: 'walk', name: 'Walk'}, {id: 'write', name: 'Write'}], {'2027-05-21': {bed: false}, '2027-05-22': {sweets: false, walk: true}})
  assert.deepEqual(shown(store, SATURDAY), [['Read', false], ['Write', false], ['Walk', true]])
  assert.deepEqual(shown(marked([SWEETS], {'2027-05-22': {sweets: false}}), SATURDAY), [])
})

test('last night’s bedtime waits from the morning, tonight’s never does, and yesterday’s confirmations stay on the board', () => {
  const store = marks => marked([READ, BED, SWEETS], {'2027-05-21': {bed: true}, '2027-05-22': {read: true, sweets: true}, ...marks})
  assert.deepEqual(shown(store(), SATURDAY), [['Read', true], ['Bedtime', true], ['No sweets', true]], 'Saturday evening shows Friday night’s answer')
  assert.deepEqual(shown(store(), SUNDAY), [['Read', false], ['Bedtime', false], ['No sweets', false]])
  assert.deepEqual(shown(store({'2027-05-22': {bed: true}}), SUNDAY), [['Read', false], ['No sweets', false], ['Bedtime', true]])
  assert.deepEqual(shown(store({'2027-05-22': {bed: false}}), SUNDAY), [['Read', false], ['No sweets', false]])
  assert.deepEqual(shown(marked([READ, SWEETS], {'2027-05-23': {read: true, sweets: true}}), SUNDAY), [['Read', true], ['No sweets', true]], 'an unconfirmed yesterday is not today’s')
})

test('an evening ends at 4 AM in Denver, on a clock change too', () => {
  const store = marked([BED], {'2027-05-21': {bed: true}, '2027-03-12': {bed: true}, '2027-11-05': {bed: true}})
  store.habits = [{...BED, schedule: {'2027-01-01': {every: 'day', log: 'next'}}}]
  const at = when => shown(store, new Date(when))[0][1]
  const pairs = [['2027-05-23T09:59:59Z', '2027-05-23T10:00:00Z'], ['2027-03-14T09:59:59Z', '2027-03-14T10:00:00Z'], ['2027-11-07T10:59:59Z', '2027-11-07T11:00:00Z']]
  for (const [before, after] of pairs) assert.deepEqual([at(before), at(after)], [true, false], `${before}: the night before, answered; then last night, not yet`)
  assert.equal(report(store, new Date('2027-05-23T06:30:00Z')).day, '2027-05-23', 'the day itself still turns at midnight')
})

test('on the morning a schedule changes, a habit due for last night and for today is one line, with one id', () => {
  const habit = {id: 'h', name: 'Habit', schedule: {[FROM]: {every: 'day', log: 'next'}, '2027-05-23': {every: 'day'}}}
  const store = marks => marked([habit], marks)
  assert.equal(habitsToday(store({}), clockOf(SUNDAY)).due.length, 2)
  assert.deepEqual(shown(store({}), SUNDAY), [['Habit', false]])
  assert.deepEqual(shown(store({'2027-05-22': {h: true}}), SUNDAY), [['Habit', false]], 'today is still open')
  assert.deepEqual(shown(store({'2027-05-22': {h: false}, '2027-05-23': {h: true}}), SUNDAY), [['Habit', true]])
  const id = at => report(store({}), at).habits[0].id
  assert.equal(id(SUNDAY), id(new Date('2027-05-24T18:00:00Z')), 'the id is the habit’s, whatever its schedule')
})

test('every hour of a week, the phone waits for exactly what the board counts as left', () => {
  const store = marked([BED, CALL, RUN, READ], {'2027-05-16': {bed: true}, '2027-05-17': {call: true, read: true, bed: false}, '2027-05-19': {run: true, read: true}, '2027-05-20': {bed: true, call: true}})
  for (let hour = 0; hour < 24 * 8; hour++) {
    const at = new Date(Date.UTC(2027, 4, 16, 6 + hour))
    const {left} = habitsToday(store, clockOf(at))
    assert.equal(shown(store, at).filter(([, done]) => !done).length, left, at.toISOString())
  }
})

test('no habits, or none due, is an empty list and never an error', () => {
  for (const habits of [[], [RUN], [CALL, RUN], [null, 'junk']]) assert.deepEqual(shown(marked(habits), SATURDAY), [])
  assert.deepEqual(personalReport({...base, habits: undefined}, SATURDAY).habits, [])
})

test('the day turns at midnight in Denver on both sides of a clock change', () => {
  const day = when => report({}, new Date(when)).day
  assert.deepEqual(['2027-03-14T06:59:59Z', '2027-03-14T07:00:00Z', '2027-03-15T05:59:59Z', '2027-03-15T06:00:00Z'].map(day), ['2027-03-13', '2027-03-14', '2027-03-14', '2027-03-15'])
  assert.deepEqual(['2027-11-07T05:59:59Z', '2027-11-07T06:00:00Z', '2027-11-08T06:59:59Z', '2027-11-08T07:00:00Z'].map(day), ['2027-11-06', '2027-11-07', '2027-11-07', '2027-11-08'])
})

test('ids: opaque, unique, and the same after a reorder, a rename or an edit', () => {
  const a = task('buy-milk'), b = task('call-sam'), c = task('zzz')
  const id = (r, title) => r.tasks.find(t => t.title === title).id
  const first = report({tasks: [a, b, c]})
  const moved = report({tasks: [c, b, {...a, title: 'Renamed', due: '2026-12-31'}]})
  assert.equal(id(moved, 'Renamed'), id(first, 'Task buy-milk'))
  assert.equal(id(moved, 'Task call-sam'), id(first, 'Task call-sam'))
  assert.match(first.tasks[0].id, /^task_[A-Za-z0-9_-]{22}$/)
  assert.doesNotMatch(JSON.stringify(first.tasks.map(t => t.id)), /milk|sam|zzz/)
  const odd = report({tasks: [task('same', {title: 'A'}), task('same', {title: 'B'}), {title: 'C'}], habits: [{id: 'same', name: 'x'}, {name: 'y'}, {name: 'y'}]})
  assert.equal(new Set([...odd.tasks, ...odd.habits].map(x => x.id)).size, 6, 'shared and missing ids are still told apart')
  const swapped = report({tasks: [task('same', {title: 'B'}), task('same', {title: 'A'})]})
  assert.equal(id(swapped, 'B'), id(odd, 'B'))
})

test('text: control characters out, 55 and 12 characters at most, an emoji whole or not at all', () => {
  const r = report({tasks: [task('a', {title: `a\u0000b\u202E\n${'x'.repeat(80)}`}), task('b', {title: ' \u200B '})], habits: [{id: 'h', name: 'Meditation and prayer'}]})
  assert.equal(r.tasks[0].title.length, 55)
  assert.match(r.tasks[0].title, /^a b x+…$/)
  assert.equal(r.tasks[1].title, 'Untitled')
  assert.equal(r.habits[0].title, 'Meditation…')
  assert.equal(clip('👩‍👩‍👧‍👦👩‍👩‍👧‍👦', 12, ''), '👩‍👩‍👧‍👦…')
})

test('only the fields in the contract: nothing else in the store can leave', () => {
  const store = JSON.parse(raw)
  store.tasks.push(task('leak', {title: 'Visible', due: '2026-12-01', reason: 'SECRET', role: 'SECRET', project: 'SECRET'}))
  for (const key of ['mission', 'context', 'journal', 'calendar']) store[key] = 'SECRET'
  const text = JSON.stringify(report(store))
  assert.doesNotMatch(text, /SECRET|quadrant|due|role|area/)
  assert.ok(Buffer.byteLength(text) < 1024)
  assert.deepEqual([report({}).tasks, report({}).habits], [[], []], 'an empty board is an honest empty report')
  for (const change of [r => { r.tasks[0].due = 'x' }, r => { r.mission = 'x' }, r => { r.tasks[0].done = 0 }, r => { r.tasks[0].id = 'a b' }, r => { r.tasks.push(r.tasks[0]) },
    r => { r.tasks[0].title = 'x'.repeat(56) }, r => { r.asOf = '2026-12-31' }, r => { r.habits = null }]) {
    const bad = report({tasks: [task('a')]})
    change(bad)
    assert.notDeepEqual(problems(bad), [], String(change))
  }
})

/* ---------- the routes ---------- */

// widget-keys.json: not there until the first key is made, as on GitHub.
function keyFile() {
  const file = {content: null, reads: 0, writes: [], fail: null}
  file.driver = {
    async get() {
      file.reads++
      if (file.fail) throw file.fail
      if (file.content === null) throw new StoreError('not_found')
      return {content: file.content, sha: gitBlobSha(file.content)}
    },
    async put(content, sha) {
      if ((file.content === null ? undefined : gitBlobSha(file.content)) !== sha) throw new StoreError('conflict')
      file.content = content
      file.writes.push(content)
      return {content, sha: gitBlobSha(content)}
    },
  }
  return file
}

async function serve(t, options = {}) {
  const file = options.file ?? keyFile()
  const clock = {now: NOW}
  const reads = {store: 0, fail: null, delay: 0}
  const memory = createMemoryDriver(options.store ?? raw)
  const driver = {...memory, async get() {
    reads.store++
    if (reads.delay) await new Promise(resolve => setTimeout(resolve, reads.delay).unref())
    if (reads.fail) throw reads.fail
    return memory.get()
  }}
  const server = createServer({driver, keyDriver: file.driver, repo: 'someone/data', ready: true, password: PASSWORD, secret: SECRET,
    origin: 'https://matrix.example.com', now: () => clock.now, widgetMs: 400, ...options.server})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = `http://127.0.0.1:${server.address().port}`
  // as: signed in with the password (the default), a session of the test's own making, or null.
  let own
  const cookie = async session => {
    if (session !== 'owner') return `dm_session=${signSession({exp: Date.now() + 1e6, ...session}, SECRET)}`
    own ??= fetch(`${address}/api/login`, {method: 'POST', headers: {'X-Requested-With': 'daily-matrix'}, body: JSON.stringify({password: options.server?.password ?? PASSWORD})})
      .then(res => res.headers.get('set-cookie').split(';')[0])
    return own
  }
  const call = async (route, {method = 'GET', body, headers = {}, as = 'owner'} = {}) => {
    const res = await fetch(address + route, {method, redirect: 'manual', body: body && JSON.stringify(body),
      headers: {...(as && {Cookie: await cookie(as)}), ...(method !== 'GET' && {'X-Requested-With': 'daily-matrix'}), ...headers}})
    const text = await res.text()
    return {status: res.status, headers: res.headers, text, data: text ? JSON.parse(text) : null}
  }
  const read = key => call('/api/widgets/v1/personal', {as: null, headers: key ? {Authorization: `Bearer ${key}`} : {}})
  const pair = async (device = 'My iPhone', as) => {
    const res = await call('/api/widget-keys', {method: 'POST', body: {device}, as})
    assert.equal(res.status, 201, res.text)
    return res.data
  }
  return {call, read, pair, file, clock, reads, cookie}
}

test('pairing: the exact format, shown once, kept only as a hash in its own file, and it opens the report', async t => {
  const {call, read, pair, file} = await serve(t)
  const made = await pair()
  assert.match(made.token, /^ts1_personal_[A-Za-z0-9_-]{43}$/)
  assert.match(made.token, KEY)
  const suffix = made.token.slice('ts1_personal_'.length)
  assert.equal(Buffer.from(suffix, 'base64url').length, 32)
  assert.ok(!file.content.includes(suffix) && !file.content.includes(PASSWORD))
  const listed = await call('/api/widget-keys')
  assert.deepEqual(listed.data.keys, [made.key])
  assert.doesNotMatch(listed.text, /digest|mark/)
  assert.ok(!(await call('/api/store')).text.includes('digest'), 'the page never receives the key file')

  const res = await read(made.token)
  assert.equal(res.status, 200, res.text)
  assert.deepEqual(res.data, personalReport(JSON.parse(raw), NOW))
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal(res.headers.get('vary'), 'Authorization')
  assert.match(res.headers.get('content-type'), /^application\/json/)
})

test('a scheduled board, read with a key: the same v1 fields, an empty list when nothing is due, and nothing written', async t => {
  const store = {...base, ...marked([CALL, RUN, BED], {'2027-05-21': {bed: false}, '2027-05-22': {run: true}}), weeklyReviews: {'2027-05-09': {win: 'SECRET', fix: 'SECRET'}}}
  store.habitlog['2027-05-21'].hours = 6.5
  const content = JSON.stringify(store)
  const {read, pair, call, clock} = await serve(t, {store: content})
  clock.now = SATURDAY
  const {token} = await pair()
  const quiet = await read(token)
  assert.deepEqual([quiet.status, quiet.data], [200, {v: 1, feed: 'personal', day: '2027-05-22', asOf: SATURDAY.toISOString(), tasks: [], habits: []}])
  clock.now = SUNDAY
  const {status, text, data} = await read(token)
  assert.equal(status, 200)
  assert.deepEqual(Object.keys(data), ['v', 'feed', 'day', 'asOf', 'tasks', 'habits'])
  assert.deepEqual(data.habits.map(h => [Object.keys(h).join(), h.title, h.done]), [['id,title,done', 'Bedtime', false]])
  assert.match(data.habits[0].id, /^habit_[A-Za-z0-9_-]{22}$/)
  assert.doesNotMatch(text, /SECRET|schedule|sleep|noun|Nights|hours|deadline|22:15|mark/)
  for (const method of ['PUT', 'POST', 'DELETE', 'PATCH']) {
    assert.equal((await call('/api/widgets/v1/personal', {as: null, method, headers: {Authorization: `Bearer ${token}`}})).status, 404, method)
  }
  assert.deepEqual((await call('/api/store')).data.store.habitlog, store.habitlog, 'the board is as it was')
})

test('refused without a working key: none, another, another feed, one in the address, a session; the store is never read', async t => {
  const {call, read, pair, reads} = await serve(t)
  const {token} = await pair()
  const before = reads.store
  for (const key of ['', 'x', token.slice(0, -1), `${token}x`, token.replace('personal', 'korvo'), `ts1_personal_${'A'.repeat(43)}`]) {
    const res = await read(key)
    assert.deepEqual([res.status, res.data], [401, {error: 'Unauthorized'}], key)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
  }
  assert.equal((await call('/api/widgets/v1/personal')).status, 401, 'a signed-in page')
  assert.equal((await call(`/api/widgets/v1/personal?key=${token}`, {as: null})).status, 401)
  assert.equal(reads.store, before)
  const bearer = {as: null, headers: {Authorization: `Bearer ${token}`}}
  for (const [route, method] of [['/api/store', 'GET'], ['/api/store', 'PUT'], ['/api/widget-keys', 'GET'], ['/api/widget-keys', 'POST']]) assert.equal((await call(route, {...bearer, method})).status, 401, `the key on ${method} ${route}`)
  assert.equal((await call('/api/widgets/v1/personal', {...bearer, method: 'PUT'})).status, 404, 'read only')
})

test('replaced, revoked and expired keys stop at once', async t => {
  const {call, read, pair, clock} = await serve(t)
  const first = await pair()
  const second = (await call(`/api/widget-keys/${first.key.id}/replace`, {method: 'POST'})).data
  assert.equal(second.key.device, 'My iPhone')
  assert.deepEqual([(await read(first.token)).status, (await read(second.token)).status], [401, 200])
  assert.equal((await call(`/api/widget-keys/${first.key.id}/replace`, {method: 'POST'})).status, 404)
  const day = 86_400_000
  clock.now = new Date(NOW.getTime() + KEY_DAYS * day - 1)
  assert.equal((await read(second.token)).status, 200)
  clock.now = new Date(NOW.getTime() + KEY_DAYS * day)
  assert.equal((await read(second.token)).status, 401)
  assert.equal((await call('/api/widget-keys')).data.keys[0].expired, true)
  clock.now = NOW
  assert.equal((await call(`/api/widget-keys/${second.key.id}`, {method: 'DELETE'})).status, 200)
  assert.equal((await read(second.token)).status, 401)
  assert.deepEqual((await call('/api/widget-keys')).data.keys, [])
})

test('signing out leaves the widget; a new password, another data repository or GitHub access taken away ends it', async t => {
  const file = keyFile()
  const one = await serve(t, {file})
  const {token} = await one.pair()
  await one.call('/api/logout', {method: 'POST'})
  assert.equal((await one.read(token)).status, 200)
  const status = async server => (await (await serve(t, {file, server})).read(token)).status
  assert.equal(await status({}), 200, 'the same settings, another server')
  assert.equal(await status({password: 'another long password'}), 401)
  assert.equal(await status({repo: 'someone-else/data'}), 401, "a key never opens another person's store")
  assert.equal(await status({secret: 'another-secret'}), 401)
  assert.equal(await status({password: '', clientId: 'id', clientSecret: 'shh', allowed: ['octo']}), 403, 'password sign-in turned off')

  const github = {clientId: 'id', clientSecret: 'shh', allowed: ['octo']}
  const two = await serve(t, {file: keyFile(), server: github})
  const octo = await two.pair('Phone', {login: 'Octo'})
  assert.equal((await two.read(octo.token)).status, 200)
  const gone = await serve(t, {file: two.file, server: {...github, allowed: ['someone']}})
  assert.equal((await gone.read(octo.token)).status, 403)
})

test('a session from before a change of password opens the board but makes no key', async t => {
  const file = keyFile()
  const before = await serve(t, {file})
  const {key} = await before.pair()
  const Cookie = await before.cookie('owner')
  const after = await serve(t, {file, server: {password: 'another long password'}})
  const old = (route, method = 'GET') => after.call(route, {method, as: null, headers: {Cookie}, body: method === 'POST' ? {device: 'Theirs'} : undefined})
  assert.equal((await old('/api/store')).status, 200, 'as before this feature')
  assert.equal((await old('/api/widget-keys', 'POST')).status, 403)
  assert.equal((await old(`/api/widget-keys/${key.id}/replace`, 'POST')).status, 403)
  assert.equal((await old('/api/widget-keys')).status, 403)
  assert.equal((await after.call('/api/widget-keys', {method: 'POST', as: {pw: true}, body: {device: 'Theirs'}})).status, 403, 'nor a session from before there were widgets')
  assert.equal(file.writes.length, 1)
})

test('managing keys: signed in, from this page only; one per device, even from two places at once', async t => {
  const {call, pair, file} = await serve(t)
  const post = (options = {}) => call('/api/widget-keys', {method: 'POST', body: {device: 'Phone'}, ...options})
  assert.equal((await post({as: null})).status, 401)
  assert.equal((await call('/api/widget-keys', {as: null})).status, 401)
  assert.equal((await post({headers: {Origin: 'https://evil.example'}})).status, 403)
  assert.equal((await post({headers: {Origin: 'null'}})).status, 403)
  assert.equal((await post({headers: {'X-Requested-With': ''}})).status, 403)
  assert.equal(file.content, null, 'nothing was written')
  assert.equal((await post({headers: {Origin: 'https://matrix.example.com'}})).status, 201)
  assert.equal((await post({body: {device: ' PHONE '}})).status, 409)
  for (const device of ['', '  ', 7, 'x'.repeat(41)]) assert.equal((await post({body: {device}})).status, 400)
  assert.equal((await call('/api/widget-keys/k_nope', {method: 'DELETE'})).status, 404)
  assert.equal((await call('/api/widget-keys/../store', {method: 'DELETE'})).status, 404)

  const elsewhere = await serve(t, {file}) // another server writing the same file
  await Promise.all([pair('A'), elsewhere.pair('B')])
  assert.deepEqual((await call('/api/widget-keys')).data.keys.map(k => k.device).sort(), ['A', 'B', 'Phone'])
  for (let i = 3; i < 10; i++) await pair(`Device ${i}`)
  assert.equal((await post({body: {device: 'One more'}})).status, 409)
})

test('a board with no password makes no keys', async t => {
  const {call} = await serve(t, {server: {password: '', insecure: true, ready: false}})
  assert.equal((await call('/api/widget-keys', {as: null})).status, 403)
  assert.equal((await call('/api/widgets/v1/personal', {as: null})).status, 503)
})

test('GitHub failing is a 503 with nothing in it, never empty lists and never a 401', async t => {
  const {read, pair, file, reads} = await serve(t)
  const {token} = await pair()
  const down = new StoreError('github', 'GitHub answered 401', {status: 401})
  const expect503 = async what => {
    const res = await read(token)
    assert.deepEqual([res.status, res.data], [503, {error: 'Unavailable'}], what)
  }
  reads.fail = down
  await expect503('the store')
  reads.fail = null
  file.fail = down
  await expect503('the keys')
  file.fail = new StoreError('not_found') // what GitHub says when the token has lost the repository
  reads.fail = new StoreError('not_found')
  await expect503('the repository is gone')
  await expect503('and again right after')
  file.fail = reads.fail = null
  reads.delay = 1500
  const started = Date.now()
  await expect503('too slow')
  assert.ok(Date.now() - started < 1200)
  reads.delay = 0
  assert.equal((await read(token)).status, 200)
  for (const store of ['{', '{"schema":"other"}']) {
    const broken = await serve(t, {file, store})
    assert.equal((await broken.read(token)).status, 503, store)
  }
})

test('guesses share one look at GitHub, before the first key, after it, and while GitHub is failing', async t => {
  const guess = n => `ts1_personal_${String(n).padStart(43, 'A')}`
  const {read, pair, file, reads, clock} = await serve(t)
  const burst = async (from, count) => {
    const start = [file.reads, reads.store]
    const seen = new Set((await Promise.all(Array.from({length: count}, (_, i) => read(guess(from + i))))).map(res => res.status))
    return [[...seen], file.reads - start[0], reads.store - start[1]]
  }
  assert.deepEqual(await burst(0, 15), [[401], 1, 1], 'no keys yet: one look, and one at the store to be sure')
  assert.deepEqual(await burst(20, 5), [[401], 0, 0], 'and none for a while after')
  const {token} = await pair()
  clock.now = new Date(clock.now.getTime() + 6000)
  assert.deepEqual(await burst(40, 15), [[401], 1, 0])
  file.fail = new StoreError('github', 'GitHub answered 403', {status: 403})
  clock.now = new Date(clock.now.getTime() + 6000)
  assert.deepEqual(await burst(60, 10), [[503], 1, 0])
  assert.deepEqual(await burst(80, 5), [[503], 0, 0], "it isn't asked again for each guess")
  file.fail = null
  assert.equal((await read(token)).status, 200, 'a real key is always checked')
})

test('a look that began before a revoke never brings the key back', async t => {
  const {call, read, pair, file} = await serve(t)
  const {token, key} = await pair()
  const {get} = file.driver
  let release
  file.driver.get = async () => {
    const old = await get()
    await new Promise(resolve => { release = resolve })
    return old
  }
  const slow = read(token)
  while (!release) await new Promise(resolve => setTimeout(resolve, 5))
  file.driver.get = get
  assert.equal((await call(`/api/widget-keys/${key.id}`, {method: 'DELETE'})).status, 200)
  assert.equal((await read(token)).status, 401)
  release()
  await slow
  assert.equal((await read(token)).status, 401)
})

test('the key file unreadable, or the repository out of reach, is never "no keys"', async t => {
  const {call, read, pair, file, reads} = await serve(t)
  const {token} = await pair()
  const good = file.content
  for (const content of ['', '{', '{"schema":"other","keys":[]}']) {
    file.content = content
    assert.equal((await read(token)).status, 503, JSON.stringify(content))
    assert.equal((await call('/api/widget-keys')).status, 502)
  }
  file.content = null
  reads.fail = new StoreError('not_found')
  assert.equal((await call('/api/widget-keys')).status, 502, 'the list is not shown empty')
  reads.fail = null
  file.content = good
  assert.equal((await read(token)).status, 200)
})

test('an unchanged key file costs nothing against the GitHub quota', async () => {
  const sent = []
  let body = {content: Buffer.from('one').toString('base64'), sha: '1'}
  const driver = createGitHubDriver({token: 't', repo: 'a/b', branch: 'main', path: 'widget-keys.json', message: 'Update widget-keys.json', conditional: true, fetchImpl: async (url, options) => {
    sent.push(options)
    if (options.method === 'PUT') return Response.json({content: {sha: '2'}})
    const etag = `"${body.sha}"`
    return options.headers['If-None-Match'] === etag ? new Response(null, {status: 304}) : Response.json(body, {headers: {etag}})
  }})
  assert.deepEqual(await driver.get(), {content: 'one', sha: '1'})
  assert.deepEqual(await driver.get(), {content: 'one', sha: '1'})
  assert.equal(sent[1].headers['If-None-Match'], '"1"')
  await driver.put('two', '1')
  assert.equal(JSON.parse(sent[2].body).message, 'Update widget-keys.json')
  assert.equal(sent[2].headers['If-None-Match'], undefined)
  body = {content: Buffer.from('two').toString('base64'), sha: '2'}
  assert.deepEqual(await driver.get(), {content: 'two', sha: '2'})
})

test('limits: 20 reads a minute with one key; guesses are cut off and cost GitHub almost nothing', async t => {
  const {read, pair, file} = await serve(t)
  const {token} = await pair()
  for (let i = 0; i < 20; i++) assert.equal((await read(token)).status, 200)
  const res = await read(token)
  assert.deepEqual([res.status, res.headers.get('retry-after')], [429, '60'])
  const before = file.reads
  let last
  for (let i = 0; i < 45; i++) last = await read(`ts1_personal_${String(i).padStart(43, 'A')}`)
  assert.equal(last.status, 429)
  assert.ok(file.reads - before <= 1, `${file.reads - before} reads`)
})
