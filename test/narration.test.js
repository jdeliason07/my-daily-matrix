// Every line the narrator must say has a recording, and every recording fits its line.
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import test from 'node:test'
import {weeklyLines} from '../lib/narration.js'
import {primingLines} from '../lib/plan.js'
import {sentences} from '../lib/session.js'

const folder = new URL('../public/voice/', import.meta.url)
const lines = JSON.parse(readFileSync(new URL('lines.json', folder), 'utf8'))

test('every line of every session is recorded, with nothing left over', () => {
  const needed = [...new Set([...weeklyLines(), ...primingLines()])]
  assert.deepEqual(needed.filter(line => !lines[line]), [], 'change a line of the script and it must be recorded again')
  assert.deepEqual(Object.keys(lines).filter(line => !needed.includes(line)), [])
  assert.deepEqual(readdirSync(folder).filter(f => f !== 'lines.json').sort(), Object.values(lines).map(l => l.file).sort())
})

test('each sentence has its own place in the recording, at an unhurried pace', () => {
  for (const [line, {file, cuts}] of Object.entries(lines)) {
    assert.match(file, /^[a-z0-9]+\.mp3$/)
    const parts = sentences(line)
    assert.equal(cuts.length, parts.length, line)
    cuts.forEach(([from, to], i) => {
      assert.ok(from >= (cuts[i - 1]?.[1] ?? 0) && to > from, `${line}: sentence ${i + 1}`)
      const words = parts[i].split(/\s+/).length
      const pace = words / (to - from) * 60
      if (words > 5) assert.ok(pace > 75 && pace < 260, `${Math.round(pace)} words a minute: ${parts[i]}`)
    })
  }
})
