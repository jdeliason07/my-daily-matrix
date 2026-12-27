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
async function open(t, {size = DESKTOP, password = '', store = JSON.parse(raw)} = {}) {
  const file = path.join(dir, `store-${++nextId}.json`)
  await writeFile(file, JSON.stringify(store))
  const driver = createFileDriver(file)
  const state = {failing: false}
  const put = driver.put
  driver.put = (...args) => (state.failing ? Promise.reject(new Error('down')) : put(...args))
  const server = createServer({driver, password, insecure: !password, ready: !!password, secret: 'test'})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`

  const {browserContextId} = await send('Target.createBrowserContext')
  const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId})
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true})
  const cdp = (method, params) => send(method, params, sessionId)
  const [width, height] = size
  await cdp('Page.enable')
  await cdp('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: size === PHONE})
  t.after(async () => {
    await send('Target.disposeBrowserContext', {browserContextId}).catch(() => {})
    server.closeAllConnections()
    server.close()
  })

  const page = {
    state, cdp,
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
      await page.click('.btn-link', 'Restore Learn chess')
      await page.has('[data-fold="goal-individual"]', 'Learn chess')

      await page.click('.btn-link', 'Edit habits')
      await page.fill('#habits-body textarea', 'reading\nEvening walk')
      await page.click('#habits-body .btn', 'Save')
      await page.has('.hn', 'Evening walk')
      await page.click('.cell.today:not(.on)')
      await page.has('.streak', '1 day')

      await page.click('.btn-link', 'Edit priorities')
      await page.fill('#priorities-body textarea', 'Priority 2\nPriority 1')
      await page.click('#priorities-body .btn', 'Save')
      await page.has('.prio li:first-child', 'Priority 2')

      await page.click('.btn-link', 'Edit roles')
      await page.fill('#roles-body textarea', 'Role B\nCoach')
      await page.click('#roles-body .btn', 'Save')
      await page.click('.role .btn-link', 'Edit Coach')
      await page.fill('#roles-body textarea', '• Plan practice')
      await page.click('#roles-body .btn', 'Save')
      await page.eval(() => [...document.querySelectorAll('.send')].at(-1).click())
      await page.has('#q2', 'Plan practice')
      await page.has('.role:last-child .send', 'On matrix')

      await page.click('.btn-link', 'Edit mission')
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
    await page.click('.btn-link', 'Edit mission')
    await page.fill('#mission-body textarea', 'Half typed')
    await page.fill('#t-title', 'Meanwhile')
    await page.submit('#add')
    await page.settle()
    assert.equal(await page.eval(() => document.querySelector('#mission-body textarea').value), 'Half typed')
    assert.equal(await page.eval(() => document.querySelector('[data-fold="mission"]').classList.contains('open')), true)

    await page.click('[data-fold="habits"] .fold-btn')
    const scroll = await page.eval(() => {
      document.querySelector('.hscroll').scrollLeft = 80
      document.querySelector('.cell.today').click()
      return document.querySelector('.hscroll').scrollLeft
    })
    assert.equal(scroll, 80, 'the habit grid stays where it was scrolled')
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
    await page.click('.btn-link', 'Restore Sleep eight hours')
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

  it('dark mode is remembered', async t => {
    const page = await open(t)
    const theme = () => document.documentElement.dataset.theme
    assert.equal(await page.eval(theme), 'light')
    await page.click('#app [data-theme-set="dark"]')
    assert.equal(await page.eval(theme), 'dark')
    await page.reload()
    assert.equal(await page.eval(theme), 'dark')
    assert.equal(await page.eval(() => getComputedStyle(document.body).backgroundColor), 'rgb(10, 13, 14)')
  })
})
