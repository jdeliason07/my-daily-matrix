// Drives headless Chrome over the DevTools protocol with Node built-ins only.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {after, before} from 'node:test'
import {addDays, isoDay, todayDenver} from '../lib/logic.js'
import {createFileDriver, createMemoryDriver} from '../lib/store.js'
import {createServer} from '../server.js'

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
export const skip = !existsSync(CHROME) ? 'Chrome is not installed'
  : typeof WebSocket === 'undefined' ? 'needs Node 22 for WebSocket'
    : process.env.GITHUB_ACTIONS && process.env.RUN_BROWSER_TESTS !== '1' ? 'set RUN_BROWSER_TESTS=1 to run in Actions' : false

export const raw = await readFile(new URL('../test/fixtures/store.json', import.meta.url), 'utf8')
export const PASSWORD = 'correct horse battery'
export const DESKTOP = [1280, 900]
export const PHONE = [390, 844]
export const inDays = n => isoDay(addDays(todayDenver(), n))
// A page script that makes the page open at this instant and carry on from there.
export const startAt = iso => `{const real = Date, jump = real.parse('${iso}') - real.now(); Date = class extends real { constructor(...a) { a.length ? super(...a) : super(real.now() + jump) } static now() { return real.now() + jump } }}`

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
export async function open(t, {size = DESKTOP, password = '', store = JSON.parse(raw), firstRun = false, scripts = []} = {}) {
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
  const keyDriver = createMemoryDriver('{"schema":"daily-matrix-widget-keys/1","keys":[]}')
  const server = createServer({driver, keyDriver, password, insecure: !password, ready: !!password, secret: 'test'})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`

  const {browserContextId} = await send('Target.createBrowserContext')
  const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId})
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true})
  const cdp = (method, params) => send(method, params, sessionId)
  const [width, height] = size
  await cdp('Page.enable')
  const onLoad = source => cdp('Page.addScriptToEvaluateOnNewDocument', {source})
  if (!firstRun) await onLoad("localStorage.setItem('daily-matrix-demo-seen-2', '1')")
  for (const source of scripts) await onLoad(source)
  await cdp('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: size === PHONE})
  t.after(async () => {
    await send('Target.disposeBrowserContext', {browserContextId}).catch(() => {})
    server.closeAllConnections()
    server.close()
  })

  const page = {
    state, cdp, onLoad, file, driver, url,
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
    // Click the match a person could reach, optionally with exactly this text or accessible name.
    async click(selector, name) {
      const args = [selector, name ?? null]
      const find = `(s, n) => [...document.querySelectorAll(s)].find(e => e.checkVisibility({visibilityProperty: true}) && !e.closest('[inert]') && !e.disabled && (n == null || e.textContent.trim() === n || e.getAttribute('aria-label') === n))`
      await page.until(`click ${args}`, `(s, n) => { const e = (${find})(s, n); e?.click(); return !!e }`, ...args)
    },
    // Walk into a room by its stone, through home when already in another.
    async enter(key) {
      if (await page.eval(() => document.querySelector('#home').inert)) await page.click('.home-btn')
      await page.click(`.stone[data-room="${key}"]`)
      await page.until(`in ${key}`, k => !document.querySelector(`.room[data-room="${k}"]`).hidden, key)
    },
    async openTask(id) {
      await page.click(`[data-id="${id}"] .tt`)
      await page.until(`${id} is open`, () => !document.querySelector('#sheet').hidden && !!document.querySelector('#sheet .card h2'))
    },
    async closeTask() {
      await page.click('#sheet [aria-label="Close"]')
      await page.until('card closed', () => document.querySelector('#sheet').hidden)
    },
    async signOut() {
      await page.click('#settings-btn')
      await page.click('#signout')
    },
    fill: (selector, value) => page.eval((s, v) => { document.querySelector(s).value = v }, selector, value),
    submit: selector => page.eval(s => document.querySelector(s).requestSubmit(), selector),
    text: selector => page.eval(s => document.querySelector(s)?.innerText ?? null, selector),
    has: (selector, text) => page.until(`"${text}" in ${selector}`, (s, x) =>
      [...document.querySelectorAll(s)].some(e => e.textContent.includes(x)), selector, text),
    lacks: (selector, text) => page.until(`no "${text}" in ${selector}`, (s, x) =>
      ![...document.querySelectorAll(s)].some(e => e.textContent.includes(x)), selector, text),
    settle: () => page.until('save finished', () => ['', 'Saved'].includes(document.querySelector('#status').textContent)),
    ready: () => page.until('board shown', () => !document.querySelector('#app').hidden && document.querySelectorAll('#stones .stone').length === 10 && !!document.querySelector('.area')),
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

// Call once per suite: one Chrome for all of its pages.
export function useChrome() {
  before(startChrome)
  after(async () => {
    socket?.close()
    const gone = new Promise(resolve => chrome.once('exit', resolve))
    chrome.kill()
    await gone
    await rm(dir, {recursive: true, force: true, maxRetries: 5})
  })
}
