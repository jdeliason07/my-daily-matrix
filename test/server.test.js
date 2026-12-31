import assert from 'node:assert/strict'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {request} from 'node:http'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {createLimiter, deriveSecret, passwordsMatch, readSession, signSession} from '../lib/auth.js'
import {createGitHubDriver} from '../lib/github.js'
import {STARTER_VISION_BOARD} from '../lib/logic.js'
import {createFileDriver, createMemoryDriver, gitBlobSha} from '../lib/store.js'
import vercelServer, {HEADERS, configFromEnv, createServer} from '../server.js'

const raw = await readFile(new URL('./fixtures/store.json', import.meta.url), 'utf8')
const PASSWORD = 'correct horse battery'
const SECRET = 'test-secret'
const MUTATE = {'X-Requested-With': 'daily-matrix', 'Content-Type': 'application/json'}

async function serve(t, options = {}) {
  const server = createServer({driver: createMemoryDriver(raw), ready: true, password: PASSWORD, secret: SECRET, ...options})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const base = `http://127.0.0.1:${server.address().port}`
  let cookie = ''
  const call = async (route, {method = 'GET', body, headers = {}} = {}) => {
    const res = await fetch(base + route, {
      method, redirect: 'manual', headers: {...(cookie && {Cookie: cookie}), ...headers},
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    })
    const text = await res.text()
    let data = null
    try { data = JSON.parse(text) } catch {}
    return {status: res.status, headers: res.headers, text, data}
  }
  const login = async (password = PASSWORD, headers = {}) => {
    const res = await call('/api/login', {method: 'POST', headers: {...MUTATE, ...headers}, body: {password}})
    const set = res.headers.get('set-cookie')
    if (res.status === 200) cookie = set.split(';')[0]
    return res
  }
  const put = (store, baseSha) => call('/api/store', {method: 'PUT', headers: MUTATE, body: {store, baseSha}})
  return {base, call, login, put, setCookie: value => { cookie = value }}
}

const edit = (store, fn) => {
  const copy = structuredClone(store)
  fn(copy)
  return copy
}

test('nothing personal is public', async t => {
  const {call} = await serve(t)
  for (const route of ['/', '/index.html', '/app.js', '/theme.js', '/settings.js', '/widget-keys.js', '/tour.js', '/plan.js', '/alive.js', '/glyphs.js', '/pile.js', '/scene.js', '/plan-logic.js', '/app.css', '/logic.js', '/merge.js', '/sleep.js', '/habits.js', '/api/config', '/api/store']) {
    const res = await call(route)
    assert.equal(res.status, route === '/api/store' ? 401 : 200, route)
    assert.doesNotMatch(res.text, /Renew library card|Role A|correct horse/, route)
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.match(res.headers.get('content-security-policy'), /script-src 'self';/)
  }
  assert.deepEqual((await call('/api/store')).data, {error: 'Sign in required'})
  const noHeader = await call('/api/store', {method: 'PUT', body: '{}'})
  assert.equal(noHeader.status, 400)
  for (const route of ['/manifest.webmanifest', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/robots.txt', '/api/health']) {
    assert.equal((await call(route)).status, 200, route)
  }
  for (const route of ['/server.js', '/store.json', '/lib/auth.js', '/.env', '/constructor', '/api/nope']) {
    assert.equal((await call(route)).status, 404, route)
  }
})

test('planning files are served by name with the right types, and nothing beside them is', async t => {
  const {base, call} = await serve(t)
  const script = 'text/javascript; charset=utf-8'
  const clip = Object.values(JSON.parse(await readFile(new URL('../public/voice/lines.json', import.meta.url), 'utf8')))[0].file
  for (const [route, file, type] of [
    ['/planning-cues.mjs', 'lib/planning-cues.mjs', script], ['/short-plan.js', 'lib/short-plan.js', script], ['/session.js', 'lib/session.js', script], ['/week.js', 'lib/week.js', script],
    ['/weekly.js', 'public/weekly.js', script], ['/sound.js', 'public/sound.js', script],
    ['/audio/energy.mp3', 'public/audio/energy.mp3', 'audio/mpeg'], ['/audio/meditation-pads.mp3', 'public/audio/meditation-pads.mp3', 'audio/mpeg'],
    ['/narration.js', 'lib/narration.js', script], ['/voice/lines.json', 'public/voice/lines.json', 'application/json; charset=utf-8'], [`/voice/${clip}`, `public/voice/${clip}`, 'audio/mpeg'],
  ]) {
    const res = await fetch(base + route)
    assert.deepEqual([res.status, res.headers.get('content-type')], [200, type], route)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), await readFile(new URL(`../${file}`, import.meta.url)), route)
  }
  for (const route of ['/audio/', '/audio/other.mp3', '/voice/', '/voice/other.mp3', '/voice/..%2fapp.js', '/audio/..%2f..%2fserver.js', '/lib/week.js', '/test/week.test.js', '/test-support/browser.js', '/planning-cues.test.mjs']) {
    assert.equal((await call(route)).status, 404, route)
  }
})

test('password sign-in, rate limit and sign-out', async t => {
  const {call, login, setCookie} = await serve(t)
  assert.equal((await login('wrong password!')).status, 401)
  const ok = await login()
  assert.equal(ok.status, 200)
  assert.match(ok.headers.get('set-cookie'), /^dm_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600$/)
  assert.equal((await call('/api/store')).status, 200)

  const good = ok.headers.get('set-cookie').split(';')[0]
  setCookie(good.slice(0, -3) + (good.endsWith('AAA') ? 'BBB' : 'AAA'))
  assert.equal((await call('/api/store')).status, 401, 'tampered signature')
  setCookie(`dm_session=${signSession({pw: true, exp: Date.now() - 1}, SECRET)}`)
  assert.equal((await call('/api/store')).status, 401, 'expired')
  setCookie(`dm_session=${signSession({login: 'someone', exp: Date.now() + 1e6}, SECRET)}`)
  assert.equal((await call('/api/store')).status, 401, 'GitHub session while GitHub sign-in is off')

  const out = await call('/api/logout', {method: 'POST', headers: MUTATE})
  assert.match(out.headers.get('set-cookie'), /^dm_session=; .*Max-Age=0/)

  for (let i = 0; i < 8; i++) assert.equal((await login('nope nope nope')).status, 401)
  assert.equal((await login('nope nope nope')).status, 429)
  assert.equal((await login()).status, 429, 'the right password waits too')
})

test('HTTPS cookies are Secure and the limiter is per client behind a proxy', async t => {
  const {login} = await serve(t, {trustProxy: true, maxAttempts: 1})
  const from = ip => ({'X-Forwarded-For': `${ip}, 10.0.0.1`, 'X-Forwarded-Proto': 'https'})
  assert.equal((await login('wrong wrong wrong', from('1.1.1.1'))).status, 401)
  assert.equal((await login('wrong wrong wrong', from('1.1.1.1'))).status, 429)
  const other = await login(PASSWORD, from('2.2.2.2'))
  assert.equal(other.status, 200)
  assert.match(other.headers.get('set-cookie'), /; Secure$/)
})

test('saves survive a reload, merge when they can, and never overwrite newer edits', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'matrix-'))
  t.after(() => rm(dir, {recursive: true}))
  const file = path.join(dir, 'store.json')
  await writeFile(file, raw)
  const {call, login, put} = await serve(t, {driver: createFileDriver(file)})
  await login()
  const {store, sha} = (await call('/api/store')).data
  assert.equal(await readFile(file, 'utf8'), raw, 'loading does not write')

  const first = await put(edit(store, s => { s.mission = 'First' }), sha)
  assert.equal(first.status, 200)
  assert.equal(first.data.sha, gitBlobSha(await readFile(file, 'utf8')))
  assert.equal((await put(edit(store, s => { s.tasks[0].area = 'financial' }), sha)).status, 200)
  const stale = await put(edit(store, s => { s.mission = 'Stale' }), sha)
  assert.equal(stale.status, 409)
  assert.deepEqual(stale.data.conflicts, ['mission'])
  assert.equal(stale.data.store.mission, 'First')

  const again = (await call('/api/store')).data
  assert.equal(again.store.mission, 'First')
  assert.equal(again.store.tasks[0].area, 'financial')
  assert.equal(again.sha, stale.data.sha)
})

test('fields an older file lacks load, save, and survive an edit that omits them', async t => {
  const old = JSON.parse(raw)
  for (const key of ['ideas', 'bucketList', 'quarterlyGoals']) delete old[key]
  delete old.goals.individual
  const {call, login, put} = await serve(t, {driver: createMemoryDriver(JSON.stringify(old))})
  await login()
  const {store, sha} = (await call('/api/store')).data
  assert.deepEqual([store.ideas, store.bucketList, store.quarterlyGoals], [[], [], []])
  assert.deepEqual(store.goals.individual, {y1: [], y5: [], y30: []})

  const first = await put(edit(store, s => {
    s.ideas.push({id: 'i', text: 'Idea'})
    s.bucketList.push({id: 'b', text: 'Item'})
    s.quarterlyGoals.push({id: 'q', name: 'Section', goals: [{id: 'g', text: 'Goal'}]})
    s.goals.individual.y1.push({text: 'Mine'})
  }), sha)
  const second = await put(edit(first.data.store, s => {
    for (const key of ['ideas', 'bucketList', 'quarterlyGoals']) delete s[key]
    delete s.goals.individual
    s.mission = 'Later'
  }), first.data.sha)
  assert.equal(second.status, 200)
  const after = (await call('/api/store')).data.store
  assert.equal(after.mission, 'Later')
  assert.equal(after.ideas[0].text, 'Idea')
  assert.equal(after.bucketList[0].text, 'Item')
  assert.equal(after.quarterlyGoals[0].goals[0].text, 'Goal')
  assert.equal(after.goals.individual.y1[0].text, 'Mine')
})

test('vision board seeds in the response only, and stays empty once emptied', async t => {
  const driver = createMemoryDriver(raw)
  const {base, call, login, put} = await serve(t, {driver})
  await login()
  const {store, sha} = (await call('/api/store')).data
  assert.equal(store.visionBoard.length, STARTER_VISION_BOARD.length)
  assert.equal((await driver.get()).content, raw)
  const emptied = await put(edit(store, s => { s.visionBoard = [] }), sha)
  assert.deepEqual(emptied.data.store.visionBoard, [])
  assert.deepEqual((await call('/api/store')).data.store.visionBoard, [])

  // fetch() tidies "..", so send these paths exactly as written.
  for (const route of ['/vision/../server.js', '/vision/%2e%2e/server.js', '/vision/..%2fserver.js', '/vision/missing.jpg', '/vision/UP.jpg']) {
    const status = await new Promise((resolve, reject) => {
      const {hostname, port} = new URL(base)
      request({hostname, port, path: route}, res => resolve(res.resume().statusCode)).on('error', reject).end()
    })
    assert.equal(status, 404, route)
  }
})

test('bad and oversized saves are refused', async t => {
  const {call, login, put} = await serve(t)
  await login()
  const {store, sha} = (await call('/api/store')).data
  assert.equal((await put(store)).status, 400, 'no baseSha')
  assert.equal((await call('/api/store', {method: 'PUT', headers: MUTATE, body: 'not json'})).status, 400)
  const invalid = await put({...store, schema: 'other'}, sha)
  assert.deepEqual([invalid.status, invalid.data], [400, {error: 'That save was rejected.'}])
  const body = await call('/api/store', {method: 'PUT', headers: MUTATE, body: 'x'.repeat(1_200_001)})
  assert.deepEqual([body.status, body.data], [413, {error: 'Too large'}])
  const big = await put({...store, mission: 'x'.repeat(960_000)}, sha)
  assert.deepEqual([big.status, big.data], [413, {error: 'That save is too large. Use a smaller photo.'}])
})

test('driver problems have clear answers', async t => {
  const fail = code => async () => { throw Object.assign(new Error('secret detail'), {code}) }
  const cases = [[null, 503], [{get: fail('not_found')}, 404], [{get: fail('github')}, 502]]
  for (const [driver, status] of cases) {
    const {call, login} = await serve(t, {driver})
    await login()
    const res = await call('/api/store')
    assert.equal(res.status, status)
    assert.doesNotMatch(res.text, /secret detail/)
  }
})

test('the GitHub driver uses the Contents API with the previous SHA', async () => {
  const calls = []
  const replies = {
    'GET /repos/me/board': [200, {default_branch: 'trunk'}],
    'GET /repos/me/board/contents/store.json?ref=trunk': [200, {content: Buffer.from('{"é":1}').toString('base64').replace(/(.{4})/g, '$1\n'), sha: 'old'}],
    'GET /repos/me/board/git/blobs/gone': [404, {}],
    'PUT /repos/me/board/contents/store.json': [200, {content: {sha: 'new'}}],
  }
  const fetchImpl = async (url, {method, headers, body}) => {
    const at = `${method} ${url.replace('https://api.github.com', '')}`
    calls.push({at, headers, body: body && JSON.parse(body)})
    const [status, data] = replies[at]
    return new Response(JSON.stringify(data), {status})
  }
  const driver = createGitHubDriver({token: 'tok', repo: 'me/board', fetchImpl})
  assert.deepEqual(await driver.get(), {content: '{"é":1}', sha: 'old'})
  assert.equal(await driver.getBlob('gone'), null)
  assert.deepEqual(await driver.put('{"é":2}', 'old'), {content: '{"é":2}', sha: 'new'})
  const put = calls.at(-1)
  assert.deepEqual(put.body, {message: 'Update store.json', content: Buffer.from('{"é":2}').toString('base64'), sha: 'old', branch: 'trunk'})
  assert.equal(put.headers.Authorization, 'Bearer tok')
  assert.equal(calls.filter(c => c.at === 'GET /repos/me/board').length, 1, 'the branch is looked up once')

  const putKey = 'PUT /repos/me/board/contents/store.json'
  for (const [reply, code] of [[[409, {}], 'conflict'], [[422, {message: '"sha" wasn\'t supplied'}], 'conflict'], [[422, {message: 'other'}], 'github'], [[500, {}], 'github']]) {
    replies[putKey] = reply
    await assert.rejects(driver.put('{}', 'old'), {code})
  }
  assert.throws(() => createGitHubDriver({token: '', repo: 'me/board'}), {code: 'config'})
  assert.throws(() => createGitHubDriver({token: 'tok', repo: 'board'}), {code: 'config'})
})

test('GitHub sign-in accepts only allowed logins', async t => {
  let who = 'Owner'
  const fetchImpl = async url => new Response(JSON.stringify(url.includes('access_token') ? {access_token: 'x'} : {login: who}))
  const {call, setCookie} = await serve(t, {
    password: '', clientId: 'id', clientSecret: 'shh', allowed: ['owner'], origin: 'https://board.example.com', fetchImpl,
  })
  const begin = async () => {
    setCookie('')
    const res = await call('/auth/github')
    setCookie(res.headers.get('set-cookie').split(';')[0])
    return new URL(res.headers.get('location'))
  }
  const target = await begin()
  assert.equal(target.origin + target.pathname, 'https://github.com/login/oauth/authorize')
  assert.equal(target.searchParams.get('redirect_uri'), 'https://board.example.com/auth/github/callback')
  assert.equal((await call('/auth/github/callback?code=c&state=wrong')).status, 400)
  const ok = await call(`/auth/github/callback?code=c&state=${target.searchParams.get('state')}`)
  assert.equal(ok.status, 302)
  setCookie(ok.headers.getSetCookie()[0].split(';')[0])
  assert.equal((await call('/api/store')).status, 200)

  who = 'stranger'
  const next = await begin()
  assert.equal((await call(`/auth/github/callback?code=c&state=${next.searchParams.get('state')}`)).status, 403)
  assert.equal((await call('/api/login', {method: 'POST', headers: MUTATE, body: {password: ''}})).status, 404)
})

test('auth helpers and configuration', async t => {
  assert.equal(passwordsMatch('a', 'a'), true)
  assert.equal(passwordsMatch('a', 'b'), false)
  const token = signSession({pw: true, exp: Date.now() + 1000}, SECRET)
  assert.equal(readSession(token, SECRET).pw, true)
  assert.equal(readSession(token, 'other'), null)
  const limiter = createLimiter({max: 1, windowMs: 1000})
  assert.deepEqual([limiter.hit('a'), limiter.hit('a'), limiter.hit('b')], [true, false, true])

  const env = {GITHUB_REPO: 'Owner/board', GITHUB_TOKEN: 'tok', APP_PASSWORD: PASSWORD, NODE_ENV: 'production'}
  const config = configFromEnv(env)
  assert.equal(config.ready, true)
  assert.equal(config.sessionSecret, deriveSecret('tok'))
  assert.deepEqual(config.allowed, ['owner'])
  assert.equal(config.trustProxy, false)
  assert.equal(configFromEnv({...env, RAILWAY_ENVIRONMENT: 'production'}).trustProxy, true)
  assert.equal(configFromEnv({...env, APP_PASSWORD: 'elevenchars'}).ready, false)
  assert.deepEqual(configFromEnv({...env, APP_PASSWORD: 'elevenchars'}).needs, ['APP_PASSWORD must be at least 12 characters'])
  const local = {STORE_MODE: 'local', ALLOW_INSECURE_LOCAL: '1'}
  assert.equal(configFromEnv(local).insecure, true)
  assert.equal(configFromEnv({...local, NODE_ENV: 'production'}).insecure, false)

  const {call} = await serve(t, {config: configFromEnv({}), driver: null, ready: undefined, password: undefined, secret: undefined})
  const {data} = await call('/api/config')
  assert.equal(data.ready, false)
  assert.equal(data.needs.length, 4)
  assert.deepEqual((await call('/api/health')).data, {ok: true, ready: false})
})

test('Vercel gets a server to run, and the same security headers for static files', async () => {
  assert.equal(typeof vercelServer.listen, 'function')
  assert.equal(vercelServer.listening, false, 'importing the file does not open a port')
  const {headers} = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'))
  const {'Cache-Control': _, ...expected} = HEADERS
  assert.deepEqual(Object.fromEntries(headers[0].headers.map(h => [h.key, h.value])), expected)
  assert.equal(configFromEnv({VERCEL: '1'}).trustProxy, true)
})
