// Widget keys: what the iPhone reads its report with. README.md, "iPhone widget".
//
//   ts1_personal_<43 characters>   32 random bytes. Shown once, when it is made or replaced.
//
// Only a SHA-256 of each key is kept, in widget-keys.json beside store.json in the private data repository: never in the
// store, which the page and other tools read. One key per device, 90 days. A key stops at once when it is revoked or
// replaced, when the way its owner signed in is turned off, and when the password, the session secret or the data
// repository changes (`mark`). Signing out of the page doesn't stop it: a widget isn't a browser session.
import {createHash, createHmac, randomBytes} from 'node:crypto'
import {StoreError} from './github.js'
import {clean} from './widget.js'

export const KEY = /^ts1_personal_[A-Za-z0-9_-]{43}$/
export const KEY_DAYS = 90
const SCHEMA = 'daily-matrix-widget-keys/1'
const MAX_KEYS = 10
const DEVICE_MAX = 40
const RECHECK_MS = 5000

const digestOf = key => createHash('sha256').update(key).digest('hex')
const fail = (status, error) => ({status, error})
const MISSING = fail(404, 'That key is not here. It may have been revoked already.')

// driver: widget-keys.json (lib/github.js). storeReadable(): resolves when the store itself can be read. signIn(by) -> what
// a key made by that sign-in is tied to, or null when that sign-in is off: `by` is 'password' or 'github:<login>'.
// secret signs the marks. allow(digest) -> false when that key has been used too often.
export function createWidgetKeys({driver, storeReadable, secret, signIn, allow = () => true, now = () => Date.now()}) {
  // GitHub's hourly quota is shared with saving the board, so a stranger must not be able to spend it. A key this list
  // knows is checked against GitHub every time, so a revoked one stops at once. An unknown one is answered from the
  // last look, right or wrong, for RECHECK_MS; and those who ask at the same moment share one look.
  let last = {at: -Infinity, keys: [], error: null}
  let looking = null
  let started = 0
  let kept = 0
  const keep = (turn, next) => { // a slow, older look never replaces a newer one
    if (turn <= kept) return
    kept = turn
    last = next
  }
  const markOf = by => {
    const tie = signIn(by)
    return tie === null ? null : createHmac('sha256', secret).update(`widget|${tie}`).digest('hex')
  }
  const view = k => ({id: k.id, feed: 'personal', device: k.device, createdAt: k.createdAt, expiresAt: k.expiresAt, expired: !(Date.parse(k.expiresAt) > now())})

  async function fetchList() {
    let file
    try {
      file = await driver.get()
    } catch (err) {
      if (err.code !== 'not_found') throw err
      // GitHub answers "not found" both for no keys yet and for a token that lost the repository. Only the first is an empty list.
      await storeReadable()
      return {sha: undefined, keys: []}
    }
    let data = null
    try {
      data = JSON.parse(file.content)
    } catch {}
    if (data?.schema !== SCHEMA || !Array.isArray(data.keys)) throw new StoreError('invalid', 'widget-keys.json is not readable')
    return {sha: file.sha, keys: data.keys}
  }
  async function read() {
    const turn = ++started
    try {
      const list = await fetchList()
      keep(turn, {at: now(), keys: list.keys, error: null})
      return list
    } catch (err) {
      keep(turn, {...last, at: now(), error: err})
      throw err
    }
  }
  function look() {
    if (!looking) {
      const mine = looking = read().finally(() => {
        if (looking === mine) looking = null
      })
    }
    return looking
  }

  // fn(keys) -> {status, error} to leave the file alone, or {keys, ...result}. Tried again when another device wrote first.
  async function change(fn) {
    for (let attempt = 0; ; attempt++) {
      const {sha, keys} = await read()
      const {keys: next, ...result} = fn(keys)
      if (!next) return result
      try {
        await driver.put(JSON.stringify({schema: SCHEMA, keys: next}, null, 2) + '\n', sha)
      } catch (err) {
        if (err.code !== 'conflict' || attempt >= 2) throw err
        continue
      }
      keep(++started, {at: now(), keys: next, error: null})
      looking = null // a look that began before this write may still bring back the old list
      return result
    }
  }

  function make(by, device) {
    const mark = markOf(by)
    if (!mark) return null
    const key = `ts1_personal_${randomBytes(32).toString('base64url')}`
    const at = now()
    const entry = {id: `k_${randomBytes(9).toString('base64url')}`, digest: digestOf(key), device, by, mark,
      createdAt: new Date(at).toISOString(), expiresAt: new Date(at + KEY_DAYS * 86_400_000).toISOString()}
    return {key, entry}
  }
  const OFF = fail(403, 'Sign in again to manage widget keys.')

  return {
    list: async () => (await read()).keys.map(view),

    async create(by, device) {
      const name = clean(device)
      if (!name) return fail(400, 'Name the device, like "My iPhone".')
      if (name.length > DEVICE_MAX) return fail(400, `Keep the name to ${DEVICE_MAX} characters.`)
      const made = make(by, name)
      if (!made) return OFF
      return change(keys => {
        if (keys.some(k => k.device.toLowerCase() === name.toLowerCase())) return fail(409, 'That device already has a key. Replace it instead.')
        if (keys.length >= MAX_KEYS) return fail(409, `There are ${MAX_KEYS} keys. Revoke one you don't use first.`)
        return {keys: [...keys, made.entry], status: 201, token: made.key, key: view(made.entry)}
      })
    },

    // One write swaps the old key for the new, so the device never has two or none.
    replace: (by, id) => change(keys => {
      const old = keys.find(k => k.id === id)
      if (!old) return MISSING
      const made = make(by, old.device)
      if (!made) return OFF
      return {keys: keys.map(k => (k === old ? made.entry : k)), status: 201, token: made.key, key: view(made.entry)}
    }),

    revoke: id => change(keys => (keys.some(k => k.id === id) ? {keys: keys.filter(k => k.id !== id), status: 200} : MISSING)),

    // -> {status: 200} for a key that works now, else 401: unknown, revoked, expired or made before a change of password;
    // 403: its owner's way of signing in is off; 429: used too often. Throws when GitHub can't say, which is never a 401:
    // that would clear the phone.
    async check(key) {
      if (typeof key !== 'string' || !KEY.test(key)) return {status: 401}
      const digest = digestOf(key)
      const find = keys => keys.find(k => k.digest === digest)
      if (find(last.keys)) {
        if (!allow(digest)) return {status: 429}
      } else if (now() - last.at < RECHECK_MS) {
        if (last.error) throw last.error
        return {status: 401}
      }
      const found = find((await look()).keys)
      if (!found || !(Date.parse(found.expiresAt) > now())) return {status: 401}
      const mark = markOf(found.by)
      if (mark === null) return {status: 403}
      return {status: mark === found.mark ? 200 : 401}
    },
  }
}
