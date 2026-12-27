// Cookie sessions, password compare and the login rate limiter.
import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto'

export const COOKIE = 'dm_session'
export const SESSION_SECONDS = 14 * 24 * 60 * 60

const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest()
const hmac = (secret, body) => createHmac('sha256', secret).update(body).digest()

export const deriveSecret = token => createHmac('sha256', 'daily-matrix-session-v1').update(token).digest('hex')

export const passwordsMatch = (input, expected) => timingSafeEqual(sha256(input), sha256(expected))

export function signSession(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${hmac(secret, body).toString('base64url')}`
}

export function readSession(token, secret) {
  if (typeof token !== 'string' || !secret) return null
  const [body, signature, extra] = token.split('.')
  if (!body || !signature || extra !== undefined) return null
  const given = Buffer.from(signature, 'base64url')
  const expected = hmac(secret, body)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return typeof payload?.exp === 'number' && payload.exp > Date.now() ? payload : null
  } catch {
    return null
  }
}

export function parseCookies(header) {
  const out = {}
  for (const part of String(header ?? '').split(';')) {
    const eq = part.indexOf('=')
    if (eq < 1) continue
    const value = part.slice(eq + 1).trim()
    try {
      out[part.slice(0, eq).trim()] = decodeURIComponent(value)
    } catch {
      out[part.slice(0, eq).trim()] = value
    }
  }
  return out
}

export const sessionFromRequest = (req, secret) => readSession(parseCookies(req.headers.cookie)[COOKIE], secret)

export const cookie = (name, value, maxAge, secure) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`

export const sessionCookie = (payload, secret, {secure = false} = {}) =>
  cookie(COOKIE, signSession(payload, secret), SESSION_SECONDS, secure)

export const clearCookie = ({secure = false} = {}) => cookie(COOKIE, '', 0, secure)

export function createLimiter({max = 8, windowMs = 15 * 60 * 1000} = {}) {
  const hits = new Map()
  return {
    hit(key) {
      const now = Date.now()
      for (const [k, times] of hits) {
        const recent = times.filter(t => now - t < windowMs)
        if (recent.length) hits.set(k, recent)
        else hits.delete(k)
      }
      // Past the limit there is nothing more to remember, so the list stays short.
      const times = hits.get(key) ?? []
      if (times.length > max) return false
      times.push(now)
      hits.set(key, times)
      return times.length <= max
    },
    reset: key => hits.delete(key),
  }
}

export const randomState = () => randomBytes(24).toString('base64url')
