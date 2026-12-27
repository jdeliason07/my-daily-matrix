// File and memory drivers, the write lock, and commits with optimistic locking.
import {readFile, rename, writeFile} from 'node:fs/promises'
import {StoreError, gitBlobSha} from './github.js'
import {mergeStores} from './merge.js'
import {PROTECTED_KEYS, STORE_JSON_MAX, assertStore, assertWeeklyPlans, fillStore, prepareStore, stringifyStore} from './logic.js'

export {gitBlobSha}

// Writes run one at a time; a failed write does not block the next.
export function createLock() {
  let tail = Promise.resolve()
  return job => {
    const run = tail.then(job)
    tail = run.catch(() => {})
    return run
  }
}

function createDriver(read, write) {
  const seen = new Map() // every version this process has read or written, by blob SHA
  const remember = content => {
    const sha = gitBlobSha(content)
    seen.set(sha, content)
    return {content, sha}
  }
  return {
    get: async () => remember(await read()),
    getBlob: async sha => seen.get(sha) ?? null,
    async put(content, sha) {
      if (remember(await read()).sha !== sha) throw new StoreError('conflict', 'the file changed')
      await write(content)
      return remember(content)
    },
  }
}

export function createFileDriver(filePath) {
  return createDriver(
    async () => {
      try {
        return await readFile(filePath, 'utf8')
      } catch (err) {
        if (err.code === 'ENOENT') throw new StoreError('not_found', 'store file is missing')
        throw err
      }
    },
    async content => {
      const temp = `${filePath}.${process.pid}.tmp`
      await writeFile(temp, content)
      await rename(temp, filePath)
    },
  )
}

export function createMemoryDriver(initialContent) {
  let current = initialContent
  return createDriver(async () => current, async content => { current = content })
}

export async function commitStore(driver, proposed, baseSha, now = new Date()) {
  assertStore(proposed)
  assertWeeklyPlans(proposed)
  let ours = structuredClone(proposed)
  let base = baseSha

  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await driver.get()
    const saved = JSON.parse(current.content)

    if (current.sha === base) {
      const next = prepareStore(fillStore(ours, saved), now)
      assertStore(next)
      const content = stringifyStore(next)
      if (content.length > STORE_JSON_MAX) throw new StoreError('too_large', 'store.json is too large')
      if (content === current.content) return {store: next, sha: current.sha}
      try {
        const {sha} = await driver.put(content, current.sha)
        return {store: next, sha}
      } catch (err) {
        if (err.code !== 'conflict') throw err
        continue // another writer won the race; read again and merge
      }
    }

    const conflict = conflicts => new StoreError('conflict', 'the saved store changed', {store: fillStore(structuredClone(saved)), sha: current.sha, conflicts})
    const blob = await driver.getBlob(base)
    if (blob == null) throw conflict(['base'])

    // Compare all three versions in the filled-in form the client was given, so a field that
    // an older file lacked is not mistaken for an addition or a deletion.
    const ancestor = fillStore(JSON.parse(blob))
    for (const key of PROTECTED_KEYS) {
      if (ours[key] === undefined && ancestor[key] !== undefined) ours[key] = structuredClone(ancestor[key])
    }
    const merged = mergeStores(ancestor, fillStore(ours, ancestor), fillStore(structuredClone(saved), ancestor))
    if (merged.conflicts.length) throw conflict(merged.conflicts.slice(0, 20))
    ours = merged.store
    base = current.sha
  }

  const latest = await driver.get()
  throw new StoreError('conflict', 'too many concurrent writes', {
    store: fillStore(JSON.parse(latest.content)), sha: latest.sha, conflicts: ['retry'],
  })
}
