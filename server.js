import {randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {
  SESSION_SECONDS, clearCookie, cookie, createLimiter, deriveSecret, parseCookies, passwordsMatch,
  randomState, readSession, sessionCookie, sessionFromRequest, signSession,
} from './lib/auth.js'
import {createGitHubDriver} from './lib/github.js'
import {assertStore, fillStore} from './lib/logic.js'
import {commitStore, createFileDriver, createLock} from './lib/store.js'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const BODY_MAX = 1_200_000
const MIN_PASSWORD = 12
const POLL_MS = 15_000

export const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src 'self' data: https:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'Cache-Control': 'no-store',
}

const JS = 'text/javascript; charset=utf-8'
const HTML = 'text/html; charset=utf-8'
const KEEP = {'Cache-Control': 'public, max-age=86400'}
const STATIC = {
  '/': ['public/index.html', HTML],
  '/index.html': ['public/index.html', HTML],
  '/app.js': ['public/app.js', JS],
  '/theme.js': ['public/theme.js', JS],
  '/settings.js': ['public/settings.js', JS],
  '/tour.js': ['public/tour.js', JS],
  '/plan.js': ['public/plan.js', JS],
  '/alive.js': ['public/alive.js', JS],
  '/glyphs.js': ['public/glyphs.js', JS],
  '/pile.js': ['public/pile.js', JS],
  '/scene.js': ['public/scene.js', JS],
  '/plan-logic.js': ['lib/plan.js', JS],
  '/weekly.js': ['public/weekly.js', JS],
  '/sound.js': ['public/sound.js', JS],
  '/week.js': ['lib/week.js', JS],
  '/sleep.js': ['lib/sleep.js', JS],
  '/habits.js': ['public/habits.js', JS],
  '/session.js': ['lib/session.js', JS],
  '/planning-cues.mjs': ['lib/planning-cues.mjs', JS],
  '/short-plan.js': ['lib/short-plan.js', JS],
  '/narration.js': ['lib/narration.js', JS],
  '/app.css': ['public/app.css', 'text/css; charset=utf-8'],
  '/logic.js': ['lib/logic.js', JS],
  '/merge.js': ['lib/merge.js', JS],
  '/manifest.webmanifest': ['public/manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/apple-touch-icon.png': ['public/apple-touch-icon.png', 'image/png'],
  '/icon-192.png': ['public/icon-192.png', 'image/png'],
  '/icon-512.png': ['public/icon-512.png', 'image/png'],
  '/audio/energy.mp3': ['public/audio/energy.mp3', 'audio/mpeg', KEEP],
  '/audio/meditation-pads.mp3': ['public/audio/meditation-pads.mp3', 'audio/mpeg', KEEP],
  '/audio/meditation-bowls.mp3': ['public/audio/meditation-bowls.mp3', 'audio/mpeg', KEEP],
  '/audio/meditation-tide.mp3': ['public/audio/meditation-tide.mp3', 'audio/mpeg', KEEP],
  '/voice/lines.json': ['public/voice/lines.json', 'application/json; charset=utf-8', KEEP],
}

export function configFromEnv(env = process.env) {
  const token = env.GITHUB_TOKEN ?? ''
  const repo = env.GITHUB_REPO ?? ''
  const password = env.APP_PASSWORD ?? ''
  const clientId = env.GITHUB_CLIENT_ID ?? ''
  const clientSecret = env.GITHUB_CLIENT_SECRET ?? ''
  const sessionSecret = env.SESSION_SECRET || (token ? deriveSecret(token) : '')
  const local = env.STORE_MODE === 'local'
  const passwordOk = password.length >= MIN_PASSWORD
  const githubOk = !!(clientId && clientSecret)
  const repoOk = /^[^/\s]+\/[^/\s]+$/.test(repo)
  const logins = (env.ALLOWED_GITHUB_LOGINS || repo.split('/')[0]).split(',')

  const needs = []
  if (!token) needs.push('GITHUB_TOKEN — a fine-grained personal access token for this private repo only, with Contents set to Read and write')
  if (!repoOk) needs.push('GITHUB_REPO')
  if (!passwordOk && !githubOk) {
    needs.push(password
      ? 'APP_PASSWORD must be at least 12 characters'
      : 'APP_PASSWORD — at least 12 characters — or a GitHub OAuth app (GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)')
  }
  if (!sessionSecret) needs.push('SESSION_SECRET')
  if (local) needs.push('STORE_MODE must not be "local" on a server')

  return {
    token, repo, password, passwordOk, clientId, clientSecret, githubOk, sessionSecret, local, needs,
    branch: env.GITHUB_BRANCH ?? '',
    allowed: logins.map(l => l.trim().toLowerCase()).filter(Boolean),
    origin: (env.APP_ORIGIN ?? '').replace(/\/+$/, ''),
    trustProxy: env.TRUST_PROXY === '1' || !!env.RAILWAY_ENVIRONMENT || !!env.VERCEL,
    port: Number(env.PORT) || 8080,
    localPath: env.LOCAL_STORE_PATH || './store.json',
    insecure: env.NODE_ENV !== 'production' && env.ALLOW_INSECURE_LOCAL === '1' && local,
    ready: needs.length === 0,
    pollMs: POLL_MS,
  }
}

const firstOf = header => String(header ?? '').split(',')[0].trim()

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > BODY_MAX) {
        chunks.length = 0 // keep draining so the client can read the 413
        reject(Object.assign(new Error('body too large'), {code: 'body_too_large'}))
      } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const text = await readBody(req)
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function createServer(options = {}) {
  const {config = {}} = options
  const {
    driver = null,
    ready = config.ready ?? false,
    insecure = config.insecure ?? false,
    password = config.password ?? '',
    clientId = config.clientId ?? '',
    clientSecret = config.clientSecret ?? '',
    pollMs = config.pollMs ?? POLL_MS,
    trustProxy = config.trustProxy ?? false,
    origin = config.origin ?? '',
    fetchImpl = fetch,
    maxAttempts = 8,
    windowMs = 15 * 60 * 1000,
  } = options
  const secret = (options.secret ?? config.sessionSecret) || randomBytes(32).toString('hex')
  const allowed = new Set((options.allowed ?? config.allowed ?? []).map(l => l.toLowerCase()))
  const passwordOn = password.length >= MIN_PASSWORD
  const githubOn = !!(clientId && clientSecret)
  const usable = ready || insecure
  const needs = usable ? [] : config.needs ?? []
  const limiter = createLimiter({max: maxAttempts, windowMs})
  const withLock = createLock()

  const isSecure = req => firstOf(req.headers['x-forwarded-proto']) === 'https' || !!req.socket.encrypted
  const clientIp = req => (trustProxy && firstOf(req.headers['x-forwarded-for'])) || req.socket.remoteAddress || 'unknown'
  const callbackUrl = req => `${origin || `${isSecure(req) ? 'https' : 'http'}://${req.headers.host}`}/auth/github/callback`
  const sessionEnd = () => Date.now() + SESSION_SECONDS * 1000

  function authed(req) {
    if (insecure && !passwordOn && !githubOn) return true
    const session = sessionFromRequest(req, secret)
    if (!session) return false
    if (session.login) return githubOn && allowed.has(String(session.login).toLowerCase())
    return session.pw === true && passwordOn
  }

  function send(res, status, body, headers = {}) {
    res.writeHead(status, {...HEADERS, ...headers})
    res.end(body)
  }
  const json = (res, status, data, headers = {}) =>
    send(res, status, JSON.stringify(data), {'Content-Type': 'application/json; charset=utf-8', ...headers})
  const notFound = res => json(res, 404, {error: 'Not found'})

  async function sendFile(res, file, type, headers = {}) {
    let data
    try {
      data = await readFile(path.join(ROOT, file))
    } catch {
      return notFound(res)
    }
    send(res, 200, data, {'Content-Type': type, ...headers})
  }

  async function login(req, res) {
    if (!passwordOn) return json(res, 404, {error: 'Password sign-in is off'})
    const ip = clientIp(req)
    if (!limiter.hit(ip)) return json(res, 429, {error: 'Too many tries. Wait a few minutes.'})
    const body = await readJson(req)
    if (typeof body?.password !== 'string') return json(res, 400, {error: 'Bad request'})
    if (!passwordsMatch(body.password, password)) return json(res, 401, {error: "That password doesn't match."})
    limiter.reset(ip)
    json(res, 200, {ok: true}, {'Set-Cookie': sessionCookie({pw: true, exp: sessionEnd()}, secret, {secure: isSecure(req)})})
  }

  function startGitHub(req, res) {
    const state = randomState()
    const signed = signSession({state, exp: Date.now() + 600_000}, secret)
    const query = new URLSearchParams({
      client_id: clientId, redirect_uri: callbackUrl(req), scope: 'read:user', state, allow_signup: 'false',
    })
    send(res, 302, '', {
      Location: `https://github.com/login/oauth/authorize?${query}`,
      'Set-Cookie': cookie('dm_oauth', signed, 600, isSecure(req)),
    })
  }

  async function finishGitHub(req, res, url) {
    const failed = status => json(res, status, {error: 'GitHub sign-in failed. Try again.'})
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    const pending = readSession(parseCookies(req.headers.cookie).dm_oauth, secret)
    if (!code || !state || !pending?.state || !passwordsMatch(state, pending.state)) return failed(400)

    const signal = AbortSignal.timeout(20_000)
    const tokenRes = await fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'daily-matrix'},
      body: JSON.stringify({client_id: clientId, client_secret: clientSecret, code, redirect_uri: callbackUrl(req)}),
      signal,
    }).catch(() => null)
    const token = (await tokenRes?.json().catch(() => null))?.access_token
    if (!token) return failed(401)
    const userRes = await fetchImpl('https://api.github.com/user', {
      headers: {Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'daily-matrix'},
      signal,
    }).catch(() => null)
    const name = (await userRes?.json().catch(() => null))?.login
    if (!name || !allowed.has(String(name).toLowerCase())) {
      return json(res, 403, {error: 'This GitHub account cannot open the matrix.'})
    }
    const secure = isSecure(req)
    send(res, 302, '', {
      Location: '/',
      'Set-Cookie': [sessionCookie({login: name, exp: sessionEnd()}, secret, {secure}), cookie('dm_oauth', '', 0, secure)],
    })
  }

  async function getStore(res) {
    let file
    try {
      file = await driver.get()
    } catch (err) {
      if (err.code === 'not_found') return json(res, 404, {error: 'store.json is not on the default branch yet.'})
      console.error('load failed', err.code ?? err.name, err.status ?? '')
      return json(res, 502, {error: 'Could not load from the repository.'})
    }
    const store = JSON.parse(file.content)
    assertStore(store)
    json(res, 200, {store: fillStore(store), sha: file.sha})
  }

  async function putStore(req, res) {
    const body = await readJson(req)
    if (!body?.store || typeof body.baseSha !== 'string' || !body.baseSha) return json(res, 400, {error: 'Bad request'})
    try {
      json(res, 200, await withLock(() => commitStore(driver, body.store, body.baseSha)))
    } catch (err) {
      if (err.code === 'invalid') return json(res, 400, {error: 'That save was rejected.'})
      if (err.code === 'too_large') return json(res, 413, {error: 'That save is too large. Use a smaller photo.'})
      if (err.code === 'conflict' && err.store) {
        return json(res, 409, {error: 'conflict', store: err.store, sha: err.sha, conflicts: err.conflicts})
      }
      console.error('save failed', err.code ?? err.name, err.status ?? '')
      json(res, 502, {error: 'Could not save to the repository.'})
    }
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const at = `${req.method} ${url.pathname}`

    if (at === 'POST /api/login' || at === 'POST /api/logout' || at === 'PUT /api/store') {
      if (req.headers['x-requested-with'] !== 'daily-matrix') return json(res, 400, {error: 'Bad request'})
    }

    switch (at) {
      case 'GET /api/health': return json(res, 200, {ok: true, ready: usable})
      case 'GET /robots.txt': return send(res, 200, 'User-agent: *\nDisallow: /\n', {'Content-Type': 'text/plain; charset=utf-8'})
      case 'GET /favicon.ico': return send(res, 204)
      case 'GET /api/config': return json(res, 200, {ready: usable, password: passwordOn, github: githubOn, pollMs, needs})
      case 'POST /api/login': return login(req, res)
      case 'POST /api/logout': return json(res, 200, {ok: true}, {'Set-Cookie': clearCookie({secure: isSecure(req)})})
      case 'GET /auth/github': return githubOn ? startGitHub(req, res) : notFound(res)
      case 'GET /auth/github/callback': return githubOn ? finishGitHub(req, res, url) : notFound(res)
      case 'GET /api/store':
      case 'PUT /api/store':
        if (!authed(req)) return json(res, 401, {error: 'Sign in required'})
        if (!driver) return json(res, 503, {error: 'Saving is not configured yet.'})
        return req.method === 'GET' ? getStore(res) : putStore(req, res)
    }

    if (req.method === 'GET') {
      if (Object.hasOwn(STATIC, url.pathname)) return sendFile(res, ...STATIC[url.pathname])
      const photo = /^\/vision\/([a-z0-9-]+\.jpg)$/.exec(url.pathname)
      const spoken = /^\/voice\/([a-z0-9]+\.mp3)$/.exec(url.pathname)
      if (spoken) return sendFile(res, `public/voice/${spoken[1]}`, 'audio/mpeg', KEEP)
      if (photo) return sendFile(res, `public/vision/${photo[1]}`, 'image/jpeg', KEEP)
    }
    notFound(res)
  }

  return http.createServer((req, res) => {
    route(req, res).catch(err => {
      if (err.code === 'body_too_large') return json(res, 413, {error: 'Too large'}, {Connection: 'close'})
      console.error('request failed', err.code ?? err.name)
      if (res.headersSent) res.destroy()
      else json(res, 500, {error: 'Something went wrong.'})
    })
  })
}

function serverFromEnv(config) {
  let driver = null
  if (config.ready) driver = createGitHubDriver(config)
  else if (config.insecure) driver = createFileDriver(path.resolve(config.localPath))
  return createServer({config, driver})
}

export function startFromEnv(env = process.env) {
  const config = configFromEnv(env)
  const server = serverFromEnv(config)
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`daily-matrix listening on ${server.address().port} ready=${config.ready || config.insecure}`)
  })
  return server
}

// `node server.js` listens on PORT. Vercel imports this file instead and serves the default export.
const direct = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
export default direct ? startFromEnv() : serverFromEnv(configFromEnv())
