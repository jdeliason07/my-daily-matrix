// The ten-minute plan: what it keeps, what it leaves out, and that it really takes about ten minutes.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {narrated} from '../lib/narration.js'
import {rolePractice} from '../lib/planning-cues.mjs'
import {sentences} from '../lib/session.js'
import {shortClosing, shortOpening, shortRoles} from '../lib/short-plan.js'

const ROLES = ['Brother', 'Student', 'Teammate']
const BRIEF = {commitments: ROLES.map(role => ({role, action: `Act as ${role}`})), tasks: ['Renew the card'], goals: ['A long goal']}
const parts = (previous = ['Call Sam', 'Study', 'Practice']) => [shortOpening(previous), shortRoles(ROLES), shortClosing(BRIEF)]
const words = cues => cues.flatMap(cue => [...cue.before, ...cue.during.map(line => line.text)]).join(' ')

test('it looks back, takes one role at a time, and ends with the week', () => {
  const [opening, roles, closing] = parts()
  assert.deepEqual(opening.map(cue => cue.id), ['review', 'best', 'improve', 'release', 'roles-enter'])
  assert.deepEqual(roles.map(cue => cue.id), ['role-0', 'role-1', 'role-2', 'confirm'])
  assert.deepEqual(closing.map(cue => cue.id), ['briefing', 'end'])
  assert.deepEqual([opening.at(-1), roles.at(-1), closing.at(-1)].map(cue => cue.waitFor), ['roles', 'saved', 'return'], 'each part waits for the person')
  assert.match(words(opening), /Call Sam Study Practice/)
  for (const role of ROLES) assert.match(words(closing), new RegExp(`${role}\\. Act as ${role}`))
})

test('nothing needs paper, and nothing asks for more than ten minutes allows', () => {
  for (const cues of [...parts(), ...parts([]), [...shortOpening([], {reviewOpen: true})]]) {
    assert.doesNotMatch(words(cues), /\b(pen|journal|page|underline|list as many|five minutes|two minutes|one minute)\b/i)
    assert.ok(!words(cues).includes('A long goal'))
  }
})

test('eyes are asked to open before anything has to be read or written', () => {
  const [opening, roles] = parts()
  assert.match(opening.at(-1).before[0], /^Open your eyes\./)
  assert.match(roles.at(-1).before[0], /^Open your eyes\./)
})

test('five roles work, the full script is left as it was, and too few are refused', () => {
  assert.equal(shortRoles(['A', 'B', 'C', 'D', 'E']).length, 6)
  assert.equal(rolePractice(ROLES)[0].seconds, 120)
  assert.throws(() => shortRoles(['A', 'B']), RangeError)
})

test('guided, it runs five to seven minutes, which leaves three or four to type', async () => {
  const recorded = JSON.parse(await readFile(new URL('../public/voice/lines.json', import.meta.url), 'utf8'))
  let seconds = 0
  for (const cues of parts()) {
    for (const cue of narrated(cues, {previous: ['Call Sam', 'Study', 'Practice']})) {
      if (cue.bell) seconds += 2.2
      for (const line of cue.before) {
        const said = recorded[cue.says?.[line] ?? line]
        seconds += said ? said.cuts.at(-1)[1] + sentences(line).length * 0.5 + 1.1 : 3.5
      }
      seconds += cue.seconds
    }
  }
  assert.ok(seconds > 5 * 60 && seconds < 7 * 60, `${(seconds / 60).toFixed(1)} minutes`)
})
