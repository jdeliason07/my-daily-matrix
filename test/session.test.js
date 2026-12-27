// The cue player, driven by a fake clock with pretend speech and sound.
import assert from 'node:assert/strict'
import test from 'node:test'
import {closing, opening, rolePractice} from '../lib/planning-cues.mjs'
import {READ_THEM, narrated} from '../lib/narration.js'
import {createSession, readingTime, sentences} from '../lib/session.js'

const settle = () => new Promise(resolve => setImmediate(resolve))

function rig({wordMs = 420, voiced = true} = {}) {
  let now = 0
  let timers = []
  const log = [] // {at, kind, ...}
  const note = (kind, extra) => log.push({at: now, kind, ...extra})
  const r = {
    log, wordMs, voiced, own: [], soundOk: true, voiceOk: true, speaking: 0, most: 0,
    clock: {now: () => now, sleep: ms => new Promise(resolve => timers.push({due: now + ms, resolve}))},
    // Let `ms` of pretend time pass, one timer at a time.
    async pass(ms, until = () => false) {
      const end = now + ms
      for (;;) {
        await settle()
        if (until()) return true
        timers.sort((a, b) => a.due - b.due)
        if (!timers.length || timers[0].due > end) break
        const timer = timers.shift()
        now = Math.max(now, timer.due)
        timer.resolve()
      }
      now = end
      return until()
    },
    jump(ms) { now += ms }, // the device slept
    time: () => now,
    cueIs: id => () => r.session.view().cue.id === id,
    phase: (id, phase) => () => r.session.view().cue.id === id && r.session.view().phase === phase,
    span: (kind, id) => log.filter(e => e.kind === kind && e.id === id),
  }
  const speaker = {
    has: line => !r.own.includes(line),
    async speak(line, sentence) {
      const text = sentences(line)[sentence]
      if (!r.voiceOk) return false
      note('say', {text, id: r.session.view().cue.id})
      r.most = Math.max(r.most, ++r.speaking)
      const words = text.split(/\s+/).length
      let over = false
      const end = kind => {
        if (over) return
        over = true
        r.speaking--
        note(kind, {text})
      }
      await new Promise(resolve => {
        r.cancel = () => { end('cut'); resolve() }
        r.clock.sleep(words * r.wordMs).then(() => { end('said'); resolve() })
      })
      return true
    },
    cancel() { r.cancel?.() },
  }
  let bed = null
  r.session = createSession({
    clock: r.clock, voice: () => (r.voiced ? speaker : null),
    sound: {
      async bed(name, options) {
        if (name !== bed) {
          if (!name || bed) await r.clock.sleep((options.fade ?? 0) * 1000)
          note('bed', {name, offset: options.offset, fade: options.fade})
          bed = name
        }
        return r.soundOk
      },
      bell: () => note('bell', {id: r.session.view().cue.id}),
      duck: on => { r.ducked = on }, pause: () => note('pause'), resume: () => note('resume'), rewind: () => { bed = null },
    },
    onChange: view => {
      const last = log.findLast(e => e.kind === 'phase')
      if (last?.id !== view.cue.id || last.phase !== view.phase) note('phase', {id: view.cue.id, phase: view.phase})
    },
  })
  // How long a cue's clock really ran.
  r.clockOf = id => {
    const start = log.find(e => e.kind === 'phase' && e.id === id && e.phase === 'clock').at
    const after = log.filter(e => e.kind === 'phase').findIndex(e => e.id === id && e.phase === 'clock') + 1
    return [start, log.filter(e => e.kind === 'phase')[after].at]
  }
  return r
}

const near = (actual, wanted, slack, what) => assert.ok(Math.abs(actual - wanted) <= slack, `${what}: ${actual} is not ${wanted}`)

test('energy plays for 30 seconds from the moment its music starts, and the journal waits forever', async () => {
  const r = rig()
  r.session.load(opening())
  r.session.play()
  await r.pass(31_000, r.cueIs('journal'))
  const music = r.log.find(e => e.kind === 'bed')
  assert.equal(music.name, 'energy')
  const [start, end] = r.clockOf('energy')
  assert.equal(start, music.at)
  near(end - start, 30_000, 30, 'energy')
  assert.equal(r.log.find(e => e.kind === 'say').text, 'Stand up.')

  await r.pass(3_600_000)
  assert.deepEqual([r.session.view().cue.id, r.session.view().phase], ['journal', 'wait'], 'an hour later it is still waiting')
  assert.deepEqual(r.log.filter(e => e.kind === 'bed').map(e => e.name), ['energy', null], 'no focus tone yet')
  assert.equal(r.session.answer('roles'), false, 'only the right answer moves it on')
  assert.equal(r.session.answer('ready'), true)
  await r.pass(5000)
  assert.equal(r.log.findLast(e => e.kind === 'bed').name, 'focus')
  assert.equal(r.session.view().cue.id, 'review')
})

const roles = ['Brother', 'Student', 'Friend', 'Mentor', 'Teammate']
const week = n => closing({commitments: roles.slice(0, n).map(role => ({role, action: `Do the ${role} thing`, when: 'Tuesday morning'}))})

for (const n of [3, 4, 5]) {
  for (const wordMs of [420, 900]) { // a normal voice and a very slow one
    test(`the whole session with ${n} roles keeps every clock full at ${Math.round(60_000 / wordMs)} words a minute`, async () => {
      const r = rig({wordMs})
      const parts = [opening(['Finish a draft', 'Call home', 'Run twice']), rolePractice(roles.slice(0, n)), week(n)]
      r.session.load(parts[0])
      r.session.play()
      const until = async (id, limit = 3_000_000) => assert.ok(await r.pass(limit, r.phase(id, 'wait')), `reached ${id}`)
      await until('journal')
      r.session.answer('ready')
      await until('roles-enter')
      r.session.load(parts[1])
      r.session.play()
      await until('confirm')
      r.session.load(parts[2])
      r.session.play()
      await until('end')

      let clocks = 0
      for (const cue of parts.flat()) {
        if (!cue.seconds) continue
        const [start, end] = r.clockOf(cue.id)
        clocks += cue.seconds
        assert.ok(end - start >= cue.seconds * 1000 - 1, `${cue.id} is never cut short`)
        if (!cue.during.length || wordMs === 420) near(end - start, cue.seconds * 1000, 30, cue.id)
        const speech = r.log.filter(e => ['say', 'said', 'bell'].includes(e.kind) && e.at > start && e.at < end - 1)
        if (!cue.during.length) assert.deepEqual(speech, [], `${cue.id} is silent`)
        if (cue.id === 'roles-think') assert.ok(end - speech.at(-1).at >= 29_000, `30 quiet seconds, not ${end - speech.at(-1).at}`)
      }
      assert.equal(clocks, {3: 1875, 4: 2055, 5: 2235}[n]) // 31:15, 34:15, 37:15
      assert.equal(r.most, 1, 'one voice at a time')

      const bells = r.log.filter(e => e.kind === 'bell').map(e => e.id)
      assert.deepEqual(bells, parts.flat().filter(c => c.bell).map(c => c.id))
      const last = r.log.findLast(e => e.kind === 'bell')
      const faded = r.log.findLast(e => e.kind === 'bed')
      assert.deepEqual([faded.name, faded.fade], [null, 4])
      assert.ok(faded.at <= last.at, 'the tone is gone before the last bell')
      const restSpoke = r.log.findLast(e => e.kind === 'said' && e.at < r.clockOf('rest')[0]).at
      assert.ok(r.clockOf('rest')[1] - restSpoke >= 300_000, 'five full minutes after the last breathing words')
    })
  }
}

test('pausing freezes the time left, and speech picks up at a sentence', async () => {
  const r = rig()
  r.session.load(opening(), {index: 7, phase: 'clock', elapsed: 40_000, line: 3})
  assert.equal(r.session.view().remaining, 50_000, 'a draft restores the exact place, paused')
  assert.equal(r.session.view().playing, false)
  r.session.play()
  await r.pass(10_000)
  r.session.pause()
  const left = r.session.view().remaining
  near(left, 40_000, 250, 'left')
  await r.pass(600_000)
  assert.equal(r.session.view().remaining, left)
  r.session.play()
  assert.ok(await r.pass(left + 100, r.cueIs('gratitude-write')))

  await r.pass(2200 + 420 * 8) // the bell, then "Open your eyes." and part of the next sentence
  r.session.pause()
  await r.pass(5000)
  const cut = r.log.findLast(e => e.kind === 'say').text
  assert.match(cut, /^Write down where you were/)
  const before = r.log.filter(e => e.kind === 'say').length
  r.session.play()
  await r.pass(500)
  assert.equal(r.log.filter(e => e.kind === 'say')[before].text, cut, 'the cut sentence starts over')
  assert.equal(r.log.filter(e => e.text === 'Open your eyes.' && e.kind === 'say').length, 1)
  assert.equal(r.most, 1)
})

test('a slept device comes back paused with nothing missed', async () => {
  const r = rig()
  r.session.load(opening(), {index: 7, phase: 'clock', elapsed: 0, line: 3})
  r.session.play()
  await r.pass(20_000)
  r.jump(1_200_000)
  await r.pass(1000)
  const v = r.session.view()
  assert.deepEqual([v.cue.id, v.playing, v.reason], ['gratitude', false, 'away'])
  near(v.remaining, 70_000, 400, 'left')
  r.session.play()
  assert.ok(await r.pass(71_000, r.cueIs('gratitude-write')))
})

test('skip ends a timed step but never answers for you, and replay starts the step again', async () => {
  const r = rig()
  r.session.load(opening())
  r.session.play()
  await r.pass(3000)
  r.session.skip()
  await r.pass(100)
  assert.equal(r.session.view().cue.id, 'journal')
  r.session.skip()
  r.session.skip()
  await r.pass(60_000)
  assert.deepEqual([r.session.view().cue.id, r.session.view().phase], ['journal', 'wait'])
  r.session.answer('ready')
  for (const id of ['review', 'best', 'improve', 'release', 'arrive', 'gratitude']) {
    await r.pass(1500)
    assert.equal(r.session.view().cue.id, id)
    r.session.skip()
  }
  assert.ok(await r.pass(60_000, r.phase('gratitude-write', 'clock')), 'a skipped memory still offers its page')
  await r.pass(20_000)
  r.session.replay()
  assert.equal(r.session.view().remaining, 60_000)
  await r.pass(3000)
  assert.equal(r.log.findLast(e => e.kind === 'say').text, 'Open your eyes.')
  assert.equal(r.most, 1)

  r.session.load(rolePractice(roles.slice(0, 3)), {index: 6})
  r.session.play()
  await r.pass(3000)
  for (let i = 0; i < 3; i++) r.session.skip()
  assert.deepEqual([r.session.view().cue.id, r.session.view().phase], ['confirm', 'wait'], 'skip cannot save a plan')
})

test('hammering the controls leaves one voice, one clock and one bed', async () => {
  const r = rig()
  r.session.load(opening(), {index: 5})
  for (const act of ['play', 'pause', 'play', 'replay', 'replay', 'play', 'skip', 'replay', 'pause', 'play', 'play']) {
    r.session[act]()
    await r.pass(700)
  }
  const id = r.session.view().cue.id
  assert.ok(await r.pass(400_000, r.phase('gratitude', 'clock')), id)
  const start = r.time()
  assert.ok(await r.pass(95_000, r.cueIs('gratitude-write')))
  near(r.time() - start, 90_000, 30, 'one clock')
  assert.equal(r.most, 1)
  r.session.stop()
  const quiet = r.log.length
  await r.pass(600_000)
  assert.equal(r.log.length, quiet, 'nothing happens after it is closed')
})

test('when the voice or the music fails it pauses and says which', async () => {
  const r = rig()
  r.voiceOk = false
  r.session.load(opening(), {index: 2})
  r.session.play()
  await r.pass(3000)
  assert.deepEqual([r.session.view().playing, r.session.view().reason], [false, 'voice'])
  r.voiced = false // the person chose to read instead
  r.session.play()
  await r.pass(500)
  const v = r.session.view()
  assert.deepEqual([v.playing, v.reason, v.caption], [true, '', 'Rest your hands. Close your eyes. Take a slow breath in. Let it go.'])
  r.session.pause()
  r.soundOk = false
  r.session.play()
  await r.pass(500)
  assert.equal(r.session.view().reason, 'sound')
})

test('with the voice off, there is time to read before each quiet clock starts', async () => {
  const r = rig({voiced: false})
  const cues = opening()
  r.session.load(cues, {index: 7})
  r.session.play()
  assert.ok(await r.pass(200_000, r.phase('gratitude', 'clock')))
  const words = cues[7].before.join(' ').split(/\s+/).length
  assert.ok(r.time() >= words * 340, 'at an easy reading speed')
  assert.ok(await r.pass(91_000, r.cueIs('gratitude-write')))
  const [start, end] = r.clockOf('gratitude')
  near(end - start, 90_000, 30, 'the quiet is still whole')
  assert.ok(readingTime('Hi.') >= 2000)
})

test('speech is cut into sentences without breaking times or numbers', () => {
  assert.deepEqual(sentences('Where are you? Look down at your hands. Now look up.'), ['Where are you?', 'Look down at your hands.', 'Now look up.'])
  assert.deepEqual(sentences('Student. Tuesday at 4 PM. Read pages 1.5 to 3 with Sam.'), ['Student.', 'Tuesday at 4 PM.', 'Read pages 1.5 to 3 with Sam.'])
  assert.deepEqual(sentences('Tap “I’m ready” when you’re settled.'), ['Tap “I’m ready” when you’re settled.'])
  assert.deepEqual(sentences('Call at 4 p.m. on Sunday'), ['Call at 4 p.m. on Sunday'])
})

test('a loop with silence added at its ends still joins without a click', async () => {
  globalThis.window = {}
  const {seamless} = await import('../public/sound.js')
  const rate = 48_000
  const tone = Float32Array.from({length: rate * 2}, (_, i) => 0.2 * Math.sin(2 * Math.PI * 110 * i / rate))
  assert.equal(seamless([tone], rate)[0], tone, 'a clean loop is left alone')
  const padded = new Float32Array(tone.length + 2300)
  padded.set(tone, 1105)
  const [out] = seamless([padded, padded], rate)
  const step = (a, b) => Math.abs(a - b)
  const usual = 0.2 * 2 * Math.PI * 110 / rate
  assert.ok(step(out.at(-1), out[0]) < usual * 3, `the seam jumps ${step(out.at(-1), out[0])}`)
  let quietest = 1
  for (let i = 0; i < out.length; i += 480) quietest = Math.min(quietest, Math.max(...out.subarray(i, i + 480).map(Math.abs)))
  assert.ok(quietest > 0.08, 'no silent gap')
})

test('your own words are left on screen in silence, and the narrator speaks around them', async () => {
  const previous = ['Finish a draft of the talk', 'Call home']
  const r = rig()
  r.own = [...previous, 'Kite surfer.']
  r.session.load(narrated(opening(previous), {previous}), {index: 2})
  r.session.play()
  const shown = []
  assert.ok(await r.pass(120_000, () => {
    const {caption, line, phase} = r.session.view()
    if (phase === 'before' && previous.includes(caption) && shown.at(-1) !== caption) shown.push(caption)
    return r.session.view().phase === 'clock'
  }))
  assert.deepEqual(shown, previous)
  const said = r.log.filter(e => e.kind === 'say').map(e => e.text)
  assert.ok(!said.some(x => previous.includes(x)), 'never spoken')
  const [asked, closed] = [READ_THEM, 'Now close your eyes again.'].map(x => r.log.find(e => e.kind === 'say' && e.text === x).at)
  assert.ok(closed - asked > readingTime(previous[0]) + readingTime(previous[1]), 'time to read both')
  assert.ok(said.indexOf(READ_THEM) > 0 && said.indexOf('Let each one settle.') > said.indexOf('Now close your eyes again.'))

  r.session.load(narrated(rolePractice(['brother', 'Kite surfer', 'Friend'])))
  r.session.play()
  await r.pass(20_000)
  r.session.skip()
  await r.pass(5000)
  r.session.skip()
  await r.pass(20_000)
  const names = r.log.filter(e => e.kind === 'say').map(e => e.text)
  assert.ok(names.includes('Brother.'), 'a common role is spoken by name')
  assert.ok(names.includes('The second role on your list.'), 'any other is spoken by its place')
  assert.equal(r.session.view().caption, 'Walk through an ordinary day in this role. What small things need your attention? Is there a promise to keep, a call to make, something you’ve put off?')
})
