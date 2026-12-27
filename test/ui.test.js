// Drives headless Chrome over the DevTools protocol with Node built-ins only.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {after, before, describe, it} from 'node:test'
import {fileURLToPath} from 'node:url'
import {addDays, denverISODate, isoDay, quarterlyHeading, todayDenver} from '../lib/logic.js'
import {createFileDriver} from '../lib/store.js'
import {createServer} from '../server.js'

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const skip = !existsSync(CHROME) ? 'Chrome is not installed'
  : typeof WebSocket === 'undefined' ? 'needs Node 22 for WebSocket'
    : process.env.GITHUB_ACTIONS && process.env.RUN_BROWSER_TESTS !== '1' ? 'set RUN_BROWSER_TESTS=1 to run in Actions' : false

const raw = await readFile(new URL('./fixtures/store.json', import.meta.url), 'utf8')
const PHOTO = fileURLToPath(new URL('../public/icon-512.png', import.meta.url))
const PASSWORD = 'correct horse battery'
const DESKTOP = [1280, 900]
const PHONE = [390, 844]
const FOLDS = ['ideas', 'schedule', 'habits', 'priorities', 'roles', 'quarterly', 'goals', 'mission', 'accomplished', 'vision', 'bucket']
const inDays = n => isoDay(addDays(todayDenver(), n))

let chrome
let socket
let dir
let nextId = 0
const pending = new Map()

function send(method, params = {}, sessionId) {
  const id = ++nextId
  socket.send(JSON.stringify({id, method, params, sessionId}))
  return new Promise((resolve, reject) => pending.set(id, {resolve, reject, method}))
}

async function startChrome() {
  dir = await mkdtemp(path.join(tmpdir(), 'matrix-ui-'))
  chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    `--user-data-dir=${path.join(dir, 'profile')}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']})
  const url = await new Promise((resolve, reject) => {
    let log = ''
    chrome.stderr.on('data', data => {
      log += data
      const found = /DevTools listening on (ws:\S+)/.exec(log)
      if (found) resolve(found[1])
    })
    chrome.once('exit', () => reject(new Error(`Chrome stopped: ${log}`)))
  })
  socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.onmessage = ({data}) => {
    const message = JSON.parse(data)
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`))
    else call.resolve(message.result)
  }
}

// One server on its own copy of the sample store, and one page in its own browser profile.
async function open(t, {size = DESKTOP, password = '', store = JSON.parse(raw), firstRun = false} = {}) {
  const file = path.join(dir, `store-${++nextId}.json`)
  await writeFile(file, JSON.stringify(store))
  const driver = createFileDriver(file)
  const state = {failing: false, delay: 0}
  const put = driver.put
  driver.put = async (...args) => {
    if (state.failing) throw new Error('down')
    if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay))
    return put(...args)
  }
  const server = createServer({driver, password, insecure: !password, ready: !!password, secret: 'test'})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`

  const {browserContextId} = await send('Target.createBrowserContext')
  const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId})
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true})
  const cdp = (method, params) => send(method, params, sessionId)
  const [width, height] = size
  await cdp('Page.enable')
  const onLoad = source => cdp('Page.addScriptToEvaluateOnNewDocument', {source})
  if (!firstRun) await onLoad("localStorage.setItem('daily-matrix-demo-seen', '1')")
  await cdp('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: size === PHONE})
  t.after(async () => {
    await send('Target.disposeBrowserContext', {browserContextId}).catch(() => {})
    server.closeAllConnections()
    server.close()
  })

  const page = {
    state, cdp, onLoad,
    saved: async () => JSON.parse(await readFile(file, 'utf8')),
    async eval(fn, ...args) {
      const {result, exceptionDetails} = await cdp('Runtime.evaluate', {
        expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true,
      })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    },
    async until(what, fn, ...args) {
      const end = Date.now() + 10_000
      for (;;) {
        if (await page.eval(fn, ...args).catch(() => false)) return
        if (Date.now() > end) assert.fail(`timed out: ${what}`)
        await new Promise(resolve => setTimeout(resolve, 40))
      }
    },
    // Click the visible match, optionally with exactly this text or accessible name.
    async click(selector, name) {
      const args = [selector, name ?? null]
      const find = `(s, n) => [...document.querySelectorAll(s)].find(e => e.offsetParent && !e.disabled && (n == null || e.textContent.trim() === n || e.getAttribute('aria-label') === n))`
      await page.until(`click ${args}`, `(s, n) => { const e = (${find})(s, n); e?.click(); return !!e }`, ...args)
    },
    fill: (selector, value) => page.eval((s, v) => { document.querySelector(s).value = v }, selector, value),
    submit: selector => page.eval(s => document.querySelector(s).requestSubmit(), selector),
    text: selector => page.eval(s => document.querySelector(s)?.innerText ?? null, selector),
    has: (selector, text) => page.until(`"${text}" in ${selector}`, (s, x) =>
      [...document.querySelectorAll(s)].some(e => e.textContent.includes(x)), selector, text),
    lacks: (selector, text) => page.until(`no "${text}" in ${selector}`, (s, x) =>
      ![...document.querySelectorAll(s)].some(e => e.textContent.includes(x)), selector, text),
    settle: () => page.until('save finished', () => ['', 'Saved'].includes(document.querySelector('#status').textContent)),
    ready: () => page.until('board shown', () => !document.querySelector('#app').hidden && !!document.querySelector('.areas .area')),
    async reload(wait = page.ready) {
      await page.settle()
      await page.eval(() => { window.stale = true })
      await cdp('Page.reload')
      await page.until('reloaded', () => !window.stale)
      await wait()
    },
  }
  await cdp('Page.navigate', {url})
  if (!password) await page.ready()
  return page
}

describe('board in a browser', {skip, concurrency: 4}, () => {
  before(startChrome)
  after(async () => {
    socket?.close()
    const gone = new Promise(resolve => chrome.once('exit', resolve))
    chrome.kill()
    await gone
    await rm(dir, {recursive: true, force: true, maxRetries: 5})
  })

  it('stays behind the password, and edits survive a reload', async t => {
    const page = await open(t, {password: PASSWORD})
    await page.until('gate', () => !document.querySelector('#gate').hidden && !document.querySelector('#login').hidden)
    assert.doesNotMatch(await page.eval(() => document.documentElement.outerHTML), /Renew library card/)
    await page.fill('#pw', 'wrong password!')
    await page.submit('#login')
    await page.has('#gate-err', "That password doesn't match.")
    await page.fill('#pw', PASSWORD)
    await page.submit('#login')
    await page.ready()

    await page.fill('#t-title', 'Call the plumber')
    await page.fill('#t-due', denverISODate())
    await page.submit('#add')
    await page.has('#q1 .task', 'Call the plumber')
    await page.reload()
    await page.has('#q1 .task', 'Call the plumber')
    await page.click('#signout')
    await page.until('signed out', () => !document.querySelector('#gate').hidden)
  })

  it('files tasks by date and importance, and counts finished ones', async t => {
    const page = await open(t)
    for (const [title, due] of [['Soon', inDays(2)], ['Later', inDays(5)], ['Someday', '']]) {
      await page.fill('#t-title', title)
      await page.fill('#t-due', due)
      await page.submit('#add')
    }
    await page.has('#q1', 'Soon')
    await page.has('#q2', 'Later')
    await page.until('undated last', () => [...document.querySelectorAll('#q2 .tt')].at(-1).textContent.startsWith('Someday'))
    await page.click('[data-id="someday"] .icon', 'Mark not important')
    await page.has('#q4', 'Marked not important by you')
    await page.click('[data-id="later"] input')
    await page.until('struck through', () => document.querySelector('[data-id="later"]').classList.contains('done'))
    await page.click('[data-id="later"] .chip', 'No role')
    await page.has('[data-id="later"] .chip', 'Role A')
    await page.settle()
    const store = await page.saved()
    const later = store.tasks.find(x => x.id === 'later')
    assert.deepEqual([later.done, later.doneOn, later.doneQuadrant, later.role], [true, denverISODate(), 2, 'role-a'])
    assert.deepEqual(store.completedTasks[0], {title: 'Later', doneOn: denverISODate(), doneQuadrant: 2})
    await page.click('[data-id="later"] input')
    await page.settle()
    await page.until('reopened', () => !document.querySelector('[data-id="later"]').classList.contains('done'))
    await page.settle()
    assert.ok(!(await page.saved()).completedTasks.some(x => x.title === 'Later'))
  })

  it('keeps a new task when you keep tapping during slow saves', async t => {
    const page = await open(t)
    page.state.delay = 200
    await page.fill('#t-title', 'Quick hands')
    await page.submit('#add')
    for (let i = 0; i < 16; i++) {
      await page.click('[data-id="quick-hands"] [title="Change life area"]')
      await new Promise(resolve => setTimeout(resolve, 130))
    }
    await page.settle()
    const task = (await page.saved()).tasks.find(x => x.id === 'quick-hands')
    assert.equal(task?.area, 'relational', 'sixteen taps from Other land on Relational')
    assert.equal(await page.eval(() => document.querySelector('#t-title').value), '')
  })

  it('returns the text when a save fails', async t => {
    const page = await open(t)
    page.state.failing = true
    await page.fill('#t-title', 'Unlucky')
    await page.submit('#add')
    await page.has('#q2', 'Unlucky')
    await page.until('text returned', () => document.querySelector('#t-title').value === 'Unlucky')
    await page.lacks('#q2', 'Unlucky')
    await page.has('#status', 'Could not save')
    page.state.failing = false
    await page.submit('#add')
    await page.settle()
    assert.equal((await page.saved()).tasks.filter(x => x.title === 'Unlucky').length, 1)
  })

  it('adds, edits, completes and deletes ideas and bucket items', async t => {
    const page = await open(t)
    await page.fill('#idea-text', 'First line\nsecond line')
    await page.submit('#idea-add')
    await page.has('.idea:first-child', 'second line')
    await page.click('.idea:first-child .icon', 'Edit idea')
    await page.fill('.idea .item-editor textarea', 'Better idea')
    await page.click('.idea .btn', 'Save')
    await page.has('.idea:first-child', 'Better idea')
    await page.click('.idea:nth-child(2) .icon', 'Delete idea')
    await page.lacks('.idea', 'borrowed books')

    await page.fill('#bucket-text', 'Learn to sail')
    await page.fill('#bucket-note', 'Small boat')
    await page.submit('#bucket-add')
    await page.has('.bucket-item:nth-child(2)', 'Small boat')
    await page.click('.bucket-item:nth-child(2) input')
    await page.has('.bucket-item.done', 'Done ')
    await page.click('.bucket-item:nth-child(1) .icon', 'Edit item')
    await page.fill('.bucket-item .item-editor input', 'See the southern lights')
    await page.click('.bucket-item .btn', 'Save')
    await page.reload()
    await page.has('.idea', 'Better idea')
    await page.has('.bucket-item', 'See the southern lights')
    await page.has('#bucket-count', '1 open · 2 total')
    await page.click('.bucket-item:nth-child(1) .icon', 'Delete item')
    await page.has('#bucket-count', '0 open · 1 total')
  })

  for (const size of [DESKTOP, PHONE]) {
    it(`goals, habits, roles and priorities work at ${size[0]} px`, async t => {
      const page = await open(t, {size})
      const expand = async key => { if (size === PHONE) await page.click(`[data-fold="${key}"] .fold-btn`) }

      await expand('goals')
      await page.click('.btn-link', 'Edit Individual goals')
      await page.eval(() => { document.querySelector('.area .editor textarea').value = '1. Read 24 books\n- Learn chess' })
      await page.click('.area .btn', 'Save')
      await page.has('[data-fold="goal-individual"]', 'Learn chess')
      await page.click('.gcheck', 'Mark accomplished: Learn chess')
      await page.has('.win:first-child', 'Learn chess')
      await page.settle()
      const {goals, achieved} = await page.saved()
      assert.deepEqual(goals.individual.y1, [{text: 'Read 24 books', role: '', priority: 'Priority 1'}], 'tags survive an edit')
      assert.equal(achieved[0].area, 'individual')
      await expand('accomplished')
      await page.click('.btn-link', 'Reopen Learn chess')
      await page.has('[data-fold="goal-individual"]', 'Learn chess')

      await page.click('[data-edit]', 'Edit habits')
      await page.fill('#habits-body textarea', 'reading\nEvening walk')
      await page.click('#habits-body .btn', 'Save')
      await page.has('.hn', 'Evening walk')
      await page.click('.cell.today:not(.on)')
      await page.has('.streak', '1 day')

      await page.click('[data-edit]', 'Edit priorities')
      await page.fill('#priorities-body textarea', 'Priority 2\nPriority 1')
      await page.click('#priorities-body .btn', 'Save')
      await page.has('.prio li:first-child', 'Priority 2')

      await page.click('[data-edit]', 'Edit roles')
      await page.fill('#roles-body textarea', 'Role B\nCoach')
      await page.click('#roles-body .btn', 'Save')
      await page.click('.role .btn-link', 'Edit Coach')
      await page.fill('#roles-body textarea', '• Plan practice')
      await page.click('#roles-body .btn', 'Save')
      await page.eval(() => [...document.querySelectorAll('.send')].at(-1).click())
      await page.has('#q2', 'Plan practice')
      await page.has('.role:last-child .send', 'On matrix')

      await page.click('[data-edit]', 'Edit mission')
      await page.fill('#mission-body textarea', 'New mission')
      await page.click('#mission-body .btn', 'Save')
      await page.reload()
      await page.has('.mission-text', 'New mission')
      const store = await page.saved()
      assert.deepEqual(store.habits.map(x => x.id), ['reading', 'evening-walk'])
      assert.deepEqual(store.roles.map(r => [r.id, r.items]), [['role-b', ['Draft quarterly budget']], ['coach', ['Plan practice']]])
      assert.equal(store.tasks.at(-1).role, 'coach')
    })
  }

  it('folds on a phone and stays open while editing; desktop is always open', async t => {
    const state = () => [...document.querySelectorAll('[data-fold]')].map(el => {
      const btn = el.querySelector('.fold-btn')
      const {height} = btn.getBoundingClientRect()
      return {key: el.dataset.fold, open: btn.getAttribute('aria-expanded') === 'true', height, meta: getComputedStyle(el.querySelector('.fold-meta')).display !== 'none', panel: el.querySelector('.fold-panel').offsetHeight > 0}
    })
    const wide = await open(t)
    for (const f of await wide.eval(state)) assert.deepEqual([f.open, f.meta, f.panel], [true, false, true], f.key)

    const page = await open(t, {size: PHONE})
    const folds = await page.eval(state)
    for (const key of FOLDS) {
      const f = folds.find(x => x.key === key)
      assert.deepEqual([f.open, f.meta, f.panel], [false, true, false], key)
      assert.ok(f.height >= 44, `${key} is ${f.height}px tall`)
    }
    for (const q of ['#q1', '#q3', '#q4']) assert.ok(await page.eval(s => document.querySelector(s).offsetHeight > 0, q))
    const heights = () => document.documentElement.scrollHeight
    const short = await page.eval(heights)
    for (const key of FOLDS) await page.click(`[data-fold="${key}"] .fold-btn`)
    assert.ok(await page.eval(heights) > short * 1.8)
    assert.equal(await page.eval(() => document.documentElement.scrollWidth), PHONE[0], 'no sideways scrolling')

    for (const key of FOLDS) await page.click(`[data-fold="${key}"] .fold-btn`)
    await page.click('[data-edit]', 'Edit mission')
    await page.fill('#mission-body textarea', 'Half typed')
    await page.fill('#t-title', 'Meanwhile')
    await page.submit('#add')
    await page.settle()
    assert.equal(await page.eval(() => document.querySelector('#mission-body textarea').value), 'Half typed')
    assert.equal(await page.eval(() => document.querySelector('[data-fold="mission"]').classList.contains('open')), true)

    await page.click('[data-fold="habits"] .fold-btn')
    const cells = await page.eval(() => [...document.querySelectorAll('.habit:nth-child(2) .cell')].map(el => {
      const {left, right} = el.getBoundingClientRect()
      return left >= 0 && right <= innerWidth
    }))
    assert.deepEqual(cells, Array(7).fill(true), 'the whole week fits on a phone')
  })

  it('quarterly goals can be added, hit and restored into a deleted section', async t => {
    const page = await open(t, {size: PHONE})
    assert.equal(await page.text('#quarterly-title'), quarterlyHeading())
    await page.click('[data-fold="quarterly"] .fold-btn')
    await page.fill('#quarter-name', 'Health')
    await page.submit('#quarter-add')
    await page.has('.qcard:nth-child(2) h3', 'Health')
    await page.fill('.qcard:nth-child(2) .qgoal-add input', 'Sleep eight hours')
    await page.submit('.qcard:nth-child(2) .qgoal-add')
    await page.click('.gcheck', 'Hit: Sleep eight hours')
    await page.has('.win:first-child', 'Health · Quarterly')
    await page.click('.btn-link', 'Delete Health')
    await page.lacks('.qcard', 'Health')
    await page.click('[data-fold="accomplished"] .fold-btn')
    await page.click('.btn-link', 'Reopen Sleep eight hours')
    await page.has('.qcard:nth-child(2)', 'Sleep eight hours')
    assert.equal(await page.text('.qcard:nth-child(2) h3'), 'Health')
    await page.click('.btn-link', 'Rename Health')
    await page.fill('.qcard .editor input', 'Body')
    await page.click('.qcard .btn', 'Save')
    await page.reload()
    await page.has('.qcard h3', 'Body')
  })

  it('vision tiles: starters, photo upload, lightbox, edit, reorder, delete', async t => {
    const page = await open(t)
    const ids = () => [...document.querySelectorAll('.vision-tile')].map(el => el.dataset.id)
    assert.equal((await page.eval(ids)).length, 6)

    await page.click('#vision-open')
    await page.fill('.vision-add [aria-label="Title"]', 'A photo')
    await page.submit('.vision-add')
    await page.has('.vision-error', 'Choose a photo to upload.')
    const {root} = await page.cdp('DOM.getDocument')
    const {nodeId} = await page.cdp('DOM.querySelector', {nodeId: root.nodeId, selector: '.vision-add .vision-file'})
    await page.cdp('DOM.setFileInputFiles', {nodeId, files: [PHOTO]})
    await page.submit('.vision-add')
    await page.has('.vision-tile:nth-child(7)', 'A photo')
    await page.until('form closed', () => !document.querySelector('.vision-add'))
    assert.match((await page.saved()).visionBoard[6].imageUrl, /^data:image\/jpeg;base64,/)
    await page.until('photo drawn', () => {
      const img = document.querySelector('.vision-tile img')
      img.scrollIntoView()
      return img.naturalWidth === 512
    })

    await page.click('#vision-open')
    await page.click('.vision-add .vision-kind', 'Image URL')
    await page.fill('.vision-add [aria-label="Title"]', 'Linked')
    await page.fill('.vision-add [type=url]', 'http://example.com/a.jpg')
    await page.submit('.vision-add')
    await page.has('.vision-error', 'Paste an https:// image URL.')
    await page.click('.vision-add .btn', 'Cancel')

    await page.click('[data-id="vision-health"] .icon', 'Move Health & Energy left')
    await page.until('moved', () => document.querySelector('.vision-tile').dataset.id === 'vision-health')
    await page.click('[data-id="vision-health"]')
    await page.has('#lightbox .hint', '1 of 7')
    await page.click('#lightbox .btn', 'Edit')
    await page.fill('#lightbox [aria-label="Title"]', 'Strong')
    await page.click('#lightbox .btn', 'Save')
    await page.has('#lightbox h3', 'Strong')
    await page.click('#lightbox .btn', 'Move right')
    await page.has('#lightbox .hint', '2 of 7')
    await page.settle()
    await page.eval(() => document.querySelector('#lightbox .btn').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})))
    await page.until('closed', () => document.querySelector('#lightbox').hidden)
    await page.click('[data-id="vision-focus"]')
    await page.click('#lightbox .btn', 'Delete')
    await page.reload()
    const after = await page.eval(ids)
    assert.equal(after[0], 'vision-health')
    assert.equal(after.length, 6)
    assert.ok(!after.includes('vision-focus'))
  })

  it('starts dark and remembers light', async t => {
    const page = await open(t)
    const theme = () => document.documentElement.dataset.theme
    assert.equal(await page.eval(theme), 'dark')
    await page.click('#app [data-theme-set="light"]')
    assert.equal(await page.eval(theme), 'light')
    await page.reload()
    assert.equal(await page.eval(theme), 'light')
    assert.equal(await page.eval(() => getComputedStyle(document.documentElement).backgroundColor), 'rgb(244, 247, 238)')
  })

  it('the habit grid is a Sunday to Saturday week you can step back through', async t => {
    const page = await open(t)
    const row = () => [...document.querySelectorAll('.habit:nth-child(2) .cell')].map(el => [el.getAttribute('aria-label').split(', ')[1], el.disabled])
    const weekday = todayDenver().getDay()
    const now = await page.eval(row)
    assert.deepEqual(now.map(([, off]) => off), Array.from({length: 7}, (_, i) => i > weekday), 'days ahead are locked')
    await page.click('.week-bar .round', 'Earlier week')
    const last = await page.eval(row)
    assert.ok(last.every(([, off]) => !off))
    await page.click('.habit:nth-child(2) .cell:nth-of-type(7)')
    await page.settle()
    const saturday = inDays(-weekday - 1)
    assert.equal((await page.saved()).habitlog[saturday].done.reading, true, 'yesterday can still be filled in on a Sunday')
    await page.click('.week-bar .round', 'Later week')
    assert.deepEqual(await page.eval(row), now)
  })

  it('tags cycle and unlinking works', async t => {
    const page = await open(t)
    await page.fill('#t-title', 'Tagged')
    await page.submit('#add')
    const chip = title => `[data-id="tagged"] [title="${title}"]`
    for (const name of ['Priority 1', 'Priority 2', 'Priority 3', 'No priority', 'Priority 1']) {
      await page.click(chip('Change priority'))
      await page.has(chip('Change priority'), name)
    }
    await page.click(chip('Change life area'))
    await page.has(chip('Change life area'), 'Physical')
    await page.settle()
    const task = (await page.saved()).tasks.find(x => x.id === 'tagged')
    assert.deepEqual([task.project, task.area], ['Priority 1', 'physical'])
    await page.click('[data-id="tagged"] .icon', 'Remove task')
    await page.settle()
    assert.ok(!(await page.saved()).tasks.some(x => x.id === 'tagged'))
  })

  it('a task becomes urgent as its date gets close', async t => {
    const page = await open(t)
    for (const [title, flip] of [['Report', false], ['Newsletter', true]]) {
      await page.fill('#t-title', title)
      await page.fill('#t-due', inDays(4))
      await page.submit('#add')
      await page.has('#q2', title)
      if (flip) await page.click(`[data-id="${title.toLowerCase()}"] .icon`, 'Mark not important')
    }
    await page.has('#q4', 'Newsletter')
    await page.settle()
    await page.onLoad('{const real = Date, jump = 2 * 864e5; Date = class extends real { constructor(...a) { a.length ? super(...a) : super(real.now() + jump) } static now() { return real.now() + jump } }}')
    await page.reload()
    await page.has('#q1', 'Report')
    await page.has('#q3', 'Newsletter')
  })

  it('the bottom bar opens and marks sections on a phone', async t => {
    const page = await open(t, {size: PHONE})
    for (const key of ['habits', 'goals', 'vision', 'top']) {
      await page.click(`[data-go="${key}"]`)
      await page.until(`${key} is current`, k => document.querySelector(`[data-go="${k}"]`).getAttribute('aria-current') === 'true', key)
      if (key !== 'top') assert.ok(await page.eval(k => document.querySelector(`[data-fold="${k}"]`).classList.contains('open'), key))
    }
    const sizes = await page.eval(() => [...document.querySelectorAll('.dock button, #demo-btn')].map(el => el.getBoundingClientRect().height))
    assert.ok(sizes.every(h => h >= 44))
  })

  for (const size of [DESKTOP, PHONE]) {
    it(`the demo runs once, shows every step, and changes nothing at ${size[0]} px`, async t => {
      const page = await open(t, {size, firstRun: true})
      const before = JSON.stringify(await page.saved())
      const press = key => page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key, code: key})
      const slide = n => page.until(`slide ${n}`, i => document.querySelectorAll('.pips button')[i]?.getAttribute('aria-current') === 'true', n)
      await page.has('.slides', 'Your day, on one page.')
      assert.equal(await page.eval(() => document.querySelector('#app').inert), true)
      const words = await page.eval(() => [...document.querySelectorAll('.slide>p')].map(p => p.textContent.split(/\s+/).length))
      assert.ok(words.length === 4 && words.every(n => n <= 25), String(words))
      await press('ArrowRight')
      await slide(1)
      await press('ArrowLeft')
      await slide(0)
      await page.eval(() => { const track = document.querySelector('.track'); track.scrollTo({left: track.clientWidth * 2, behavior: 'instant'}) })
      await slide(2) // a swipe
      await page.click('.pips button', 'Slide 4')
      await slide(3)
      await page.has('.slides .skip', 'Skip, let me in')
      await page.click('.slides .next', 'Show me around')

      for (let i = 1; i <= 10; i++) {
        await page.has('.tip .count', `${i} of 10`)
        await page.until(`step ${i} is lit and its card is on screen`, () => {
          const tip = document.querySelector('.tip').getBoundingClientRect()
          const ring = document.querySelector('.ring').getBoundingClientRect()
          return tip.top >= 0 && tip.left >= 0 && tip.right <= innerWidth && tip.bottom <= innerHeight
            && ring.height > 30 && ring.top < innerHeight - 60 && ring.bottom > 60
        })
        assert.ok(await page.eval(() => document.querySelector('.tip').contains(document.activeElement)), 'focus stays in the card')
        assert.ok(await page.eval(() => [...document.querySelectorAll('.tip button')].every(b => Math.round(b.getBoundingClientRect().height) >= 44)))
        if (i === 3) {
          await press('ArrowLeft')
          await page.has('.tip .count', '2 of 10')
          await press('ArrowRight')
          await page.has('.tip .count', '3 of 10')
        }
        await page.click('.tip .next')
      }
      await page.has('.tour.done', "You're in. Capture one thing.")
      await page.click('.tour.done .next', 'Write an idea')
      assert.equal(await page.eval(() => document.activeElement.id), 'idea-text')
      assert.equal(await page.eval(() => document.querySelector('#app').inert), false)
      assert.equal(JSON.stringify(await page.saved()), before, 'the demo never saves')

      await page.reload()
      assert.equal(await page.eval(() => !!document.querySelector('.slides, .tour')), false, 'it does not come back')
      await page.click('#demo-btn')
      await page.has('.slides', 'Your day, on one page.')
      await press('Escape')
      await page.until('closed', () => !document.querySelector('.slides'))
      assert.equal(await page.eval(() => document.activeElement.id), 'demo-btn')
    })
  }

  // Walk the session. `answers` are the lines typed on each writing screen, in order.
  async function plan(page, span, answers) {
    const answer = async (title, list) => {
      await page.has('.sheet h1', title)
      await page.eval(values => {
        const fields = document.querySelectorAll('.sheet input[type=text], .sheet textarea')
        values.forEach((value, i) => {
          fields[i].value = value
          fields[i].dispatchEvent(new Event('input'))
        })
      }, list)
      await page.click('.sheet .btn', 'Continue')
    }
    await page.click('#plan-btn, #plan-dock')
    await page.click('.opening .btn', 'Begin')
    await page.eval(i => document.querySelectorAll('.span')[i].click(), ['week', 'month', 'quarter', 'year'].indexOf(span))
    await page.click('.opening .btn', 'Continue')
    await answer('Who am I?', answers.identity)
    await answer('Moments you are grateful for', ['The lake'])
    await answer('Who will you pray for?', ['Mom'])
    await answer('Three wins by', answers.wins)
    await page.click('.sheet .btn', 'Start')
    await page.has('.words', 'Sit up tall')
    return answer
  }

  it('a planning session guides, saves the plan and fills the matrix', async t => {
    const page = await open(t)
    const answer = await plan(page, 'week', {identity: ['a finisher'], wins: ['I launched it', 'I ran daily']})
    const line = () => [...document.querySelectorAll('.words > div:not(.gone) p')].at(-1).textContent
    await page.until('it moves on by itself', () => ![...document.querySelectorAll('.words > div:not(.gone) p')].at(-1).textContent.startsWith('Sit up'))
    const key = name => page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: name, code: name})
    const heard = []
    for (let i = 0; i < 60 && await page.eval(() => !!document.querySelector('.playing')); i++) {
      heard.push(await page.eval(line))
      await key('ArrowRight')
    }
    for (const text of ['I am a finisher', 'The lake', 'Mom', 'I launched it', 'I ran daily', 'Now, plan it.']) assert.ok(heard.includes(text), text)

    await answer('What lights me up?', ['The ski trip'])
    await answer('Biggest opportunities', ['Finish the checklist', 'Skip me'])
    await answer('Every role you carry', ['Plan the route', 'Draft quarterly budget'])
    await answer('Look back', ['Mixed week.'])
    await page.has('.sheet h1', 'Here is your plan.')
    await page.eval(() => {
      document.querySelector('[aria-label="Add Skip me"]').click()
      const day = document.querySelector('[aria-label="Day for Plan the route"]')
      day.selectedIndex = 3
      day.dispatchEvent(new Event('change'))
    })
    page.state.failing = true
    await page.click('.sheet .btn', 'Make it real')
    await page.has('.sheet .err', 'Your plan is still here')
    page.state.failing = false
    await page.click('.sheet .btn', 'Make it real')
    await page.has('.opening', 'Now create it.')
    await page.click('.opening .btn', 'Go to my board')
    await page.has('#plan-card', 'I launched it')

    const {plans, tasks} = await page.saved()
    assert.equal(plans.length, 1)
    assert.deepEqual([plans[0].horizon, plans[0].wins, plans[0].lights, plans[0].review], ['week', ['I launched it', 'I ran daily'], ['The ski trip'], 'Mixed week.'])
    const added = tasks.filter(x => x.reason.startsWith('Planned for'))
    assert.deepEqual(added.map(x => [x.title, x.role]), [['Finish the checklist', ''], ['Plan the route', 'role-a']], 'unchecked and repeated items stay off')
    const start = new Date(`${plans[0].start}T12:00:00`)
    start.setDate(start.getDate() + 2)
    assert.equal(added[1].due, isoDay(start))

    await page.click('#plan-card .btn-link', 'Read the plan')
    await page.has('.planner', 'Finish the checklist')
    await page.click('.planner .btn', 'Close')
    await page.click('#plan-btn')
    await page.click('.opening .btn', 'Begin')
    await page.eval(() => document.querySelector('.span').click())
    await page.click('.opening .btn', 'Continue')
    assert.equal(await page.eval(() => document.querySelector('.sheet input').value), 'a finisher', 'it remembers who you are')
  })

  for (const [span, size, check] of [
    ['quarter', DESKTOP, s => s.quarterlyGoals.find(q => q.name === 'Role A')?.goals.map(g => [g.text, g.role])],
    ['year', PHONE, s => s.goals.physical.y1.slice(1).map(g => [g.text, g.role ?? 'role-a'])],
  ]) {
    it(`a ${span} plan becomes ${span === 'year' ? 'yearly' : 'quarterly'} goals at ${size[0]} px`, async t => {
      const page = await open(t, {size})
      const answer = await plan(page, span, {identity: [], wins: []})
      await page.click('.player .pill', 'Skip to planning')
      await answer('What lights me up?', [])
      await answer('Biggest opportunities', [])
      await answer(span === 'year' ? 'Every part of your life' : 'Every role you carry', ['Big thing'])
      await answer('Look back', [])
      await page.click('.sheet .btn', 'Make it real')
      await page.has('.opening', 'Now create it.')
      const store = await page.saved()
      assert.deepEqual(check(store), [['Big thing', 'role-a']])
      assert.equal(store.tasks.length, JSON.parse(raw).tasks.length)
    })
  }

  it('leaving a session keeps your answers in the tab and saves nothing', async t => {
    const page = await open(t)
    await plan(page, 'month', {identity: ['patient'], wins: ['Done']})
    await page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'})
    await page.has('.ask', 'Leave for now?')
    await page.click('.ask .pill', 'Leave')
    await page.until('closed', () => !document.querySelector('.planner') && !document.querySelector('#app').inert)
    assert.equal((await page.saved()).plans, undefined)
    await page.reload()
    await page.click('#plan-btn')
    await page.click('.opening .btn', 'Pick up where I left off')
    await page.has('.sheet h1', 'Find a quiet place.')
    for (let i = 0; i < 4; i++) await page.click('.sheet .pill', 'Back')
    await page.has('.sheet h1', 'Who am I?')
    assert.equal(await page.eval(() => document.querySelector('.sheet input').value), 'patient')
  })

  it('no slide is cut off in a short window', async t => {
    for (const size of [[1280, 600], [667, 375], [360, 640]]) {
      const page = await open(t, {size, firstRun: true})
      await page.has('.slides', 'Your day, on one page.')
      const cut = await page.eval(() => [...document.querySelectorAll('.slide')].map(s => s.scrollHeight - s.clientHeight))
      assert.deepEqual(cut, [0, 0, 0, 0], size.join(' x '))
    }
  })

  it('the demo explains an empty board without filling it', async t => {
    const page = await open(t, {store: {...JSON.parse(raw), tasks: [], completedTasks: [], habits: [], habitlog: {}}})
    await page.click('#demo-btn')
    for (let i = 0; i < 4; i++) await page.click('.slides .next')
    for (let i = 0; i < 4; i++) await page.click('.tip .next')
    await page.has('.tip', 'Your tasks will appear in these four groups')
    await page.click('.tip .skip')
    assert.equal(await page.eval(() => document.querySelectorAll('.task').length), 0)
  })
})
