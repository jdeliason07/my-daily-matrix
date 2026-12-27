// Reads and writes store.json through the GitHub Contents API.
import {createHash} from 'node:crypto'

export class StoreError extends Error {
  constructor(code, message = code, extra = {}) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    Object.assign(this, extra)
  }
}

export const gitBlobSha = content =>
  createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest('hex')

const decode = content => Buffer.from(String(content).replace(/\s/g, ''), 'base64').toString('utf8')

export function createGitHubDriver({token, repo, branch = '', path = 'store.json', fetchImpl = fetch}) {
  if (!token) throw new StoreError('config', 'GITHUB_TOKEN is missing')
  if (!repo?.includes('/')) throw new StoreError('config', 'GITHUB_REPO must be owner/repo')
  let branchName = branch

  async function api(route, {method = 'GET', body} = {}) {
    const res = await fetchImpl(`https://api.github.com${route}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'daily-matrix',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? {'Content-Type': 'application/json'} : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) return data
    const {status} = res
    if (status === 404) throw new StoreError('not_found', 'not found on GitHub', {status})
    if (status === 409 || (status === 422 && /sha/i.test(data.message ?? ''))) {
      throw new StoreError('conflict', 'GitHub rejected a stale write', {status})
    }
    throw new StoreError('github', `GitHub answered ${status}`, {status})
  }

  async function resolveBranch() {
    if (!branchName) branchName = (await api(`/repos/${repo}`)).default_branch
    return branchName
  }

  return {
    async get() {
      const ref = encodeURIComponent(await resolveBranch())
      const file = await api(`/repos/${repo}/contents/${path}?ref=${ref}`)
      return {content: decode(file.content), sha: file.sha}
    },
    async getBlob(sha) {
      try {
        return decode((await api(`/repos/${repo}/git/blobs/${encodeURIComponent(sha)}`)).content)
      } catch (err) {
        if (err.code === 'not_found') return null
        throw err
      }
    },
    async put(content, sha) {
      const saved = await api(`/repos/${repo}/contents/${path}`, {
        method: 'PUT',
        body: {
          message: 'Update store.json',
          content: Buffer.from(content, 'utf8').toString('base64'),
          sha,
          branch: await resolveBranch(),
        },
      })
      return {content, sha: saved.content?.sha ?? gitBlobSha(content)}
    },
  }
}
