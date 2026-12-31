// The weekly session in a real browser: real pages, real music files, an instant narrator.
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {describe, it} from 'node:test'
import {addDays, isoDay, parseDay, setMark, todayDenver} from '../lib/logic.js'
import {planningWeek, shiftWeek, weekLabel} from '../lib/week.js'
import {DESKTOP, PASSWORD, PHONE, inDays, open, raw, skip, startAt, useChrome} from '../test-support/browser.js'

const {week: WEEK, review: LAST} = planningWeek(todayDenver())
const NEXT = shiftWeek(WEEK, 1)
const ACTIONS = {Brother: 'Call Sam for twenty minutes', 'Role A': 'Finish the first 20 problems', 'Role B': 'Send the practice schedule'}
const fixture = () => JSON.parse(raw)
const record = (actions, savedAt = '2026-12-01T00:00:00.000Z') => ({savedAt, items: actions.map((action, i) => ({roleId: ['role-a', 'role-b', 'role-c'][i], role: `Role ${'ABC'[i]}`, taskId: `t${i}`, action}))})

// The narrator's real list of lines, with each sentence cut to an instant. `said` keeps every sentence heard.
const speech = `(() => {
  window.said = []
  window.overlap = false
  const split = text => text.replace(/([.!?]["”’)]?)\\s+(?=["“‘(]?[A-Z0-9])/g, '$1\\n').split('\\n')
  const each = 0.03, texts = []
  let talking = 0
  const real = fetch
  window.fetch = async (url, ...rest) => {
    const path = String(url)
    if (window.noVoice && path.includes('/voice/')) return new Response('', {status: 404})
    if (path.endsWith('/voice/lines.json')) {
      const lines = await (await real(url, ...rest)).json()
      return new Response(JSON.stringify(Object.fromEntries(Object.keys(lines).map((line, i) => {
        texts[i] = split(line)
        return [line, {file: i + '.mp3', cuts: texts[i].map((_, k) => [k * each, (k + 1) * each])}]
      }))))
    }
    if (path.includes('/voice/')) return new Response(new TextEncoder().encode('line ' + path.match(/(\\d+)\\.mp3/)[1]))
    return real(url, ...rest)
  }
  const decode = BaseAudioContext.prototype.decodeAudioData
  BaseAudioContext.prototype.decodeAudioData = async function (data) {
    const text = data.byteLength < 20 ? new TextDecoder().decode(data) : ''
    if (!text.startsWith('line ')) return decode.call(this, data)
    const buffer = this.createBuffer(1, Math.ceil(this.sampleRate * each * 20), this.sampleRate)
    buffer.line = texts[Number(text.slice(5))]
    return buffer
  }
  const {start, stop} = AudioBufferSourceNode.prototype
  AudioBufferSourceNode.prototype.start = function (when, from, seconds) {
    if (!this.buffer.line) return start.call(this, when, from)
    said.push(this.buffer.line[Math.round(from / each)])
    if (++talking > 1) window.overlap = true
    let over = false
    this.quiet = () => { if (!over) talking--; over = true }
    this.addEventListener('ended', this.quiet)
    return start.call(this, when, from, window.slowVoice ? 0.5 : seconds)
  }
  AudioBufferSourceNode.prototype.stop = function (...a) { this.quiet?.(); return stop.apply(this, a) }
})()`
// What the music really does: which tracks start and stop, and the state of the audio clock.
const tape = `(() => {
  window.tape = []
  const {start, stop} = AudioBufferSourceNode.prototype
  AudioBufferSourceNode.prototype.start = function (...a) { if (!this.buffer.line) tape.push({on: this.loop ? 'focus' : 'energy', from: a[1] ?? 0, seconds: this.buffer.duration, at: performance.now(), state: this.context.state}); return start.apply(this, a) }
  AudioBufferSourceNode.prototype.stop = function (...a) { if (!this.buffer.line) tape.push({off: this.loop ? 'focus' : 'energy', at: performance.now()}); return stop.apply(this, a) }
  const osc = OscillatorNode.prototype.start
  OscillatorNode.prototype.start = function (...a) { if (this.frequency.value === 392) tape.push({bell: 1, at: performance.now()}); return osc.apply(this, a) }
})()`

// Pretend speech is over in an instant, so shorten the breaths after it. Clocks and fades keep real time.
const brisk = '{ const real = setTimeout; setTimeout = (fn, ms, ...a) => real(fn, ms >= 300 && ms <= 2500 ? ms / 10 : ms, ...a) }'

const visit = (t, options = {}) => open(t, {...options, scripts: [speech, tape, brisk, ...(options.scripts ?? [])]})
const phase = (page, title) => page.until(`“${title}” on screen`, x => [...document.querySelectorAll('.planner h1')].some(e => e.textContent === x), title)
const press = (page, key) => page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key, code: key})
const pick = (page, label, value) => page.eval((l, v) => {
  const el = document.querySelector(`.planner [aria-label="${l}"]`)
  el.value = v
  el.dispatchEvent(new Event('change'))
}, label, value)
const type = (page, label, value) => page.eval((l, v) => {
  const el = document.querySelector(`.planner [aria-label="${l}"]`)
  el.value = v
  el.dispatchEvent(new Event('input'))
}, label, value)

async function launch(page) {
  await page.click('#plan-btn')
  await page.click('.opening .btn', 'Begin')
  await page.click('.span b', 'This week')
  await phase(page, 'Weekly planning')
}
// Last week's count comes first, whichever length was chosen.
async function start(page) {
  await page.click('.launch .btn', 'Start')
  await phase(page, 'How last week went')
  await page.click('.look-back .btn', 'Continue')
}
async function skipTo(page, title) {
  for (let i = 0; i < 40; i++) {
    if (await page.eval(x => [...document.querySelectorAll('.planner h1')].some(e => e.textContent === x), title)) return
    await page.eval(() => [...document.querySelectorAll('.player button')].find(b => b.textContent === 'Skip')?.click())
  }
  assert.fail(`never reached ${title}`)
}
async function chooseRoles(page, names = Object.keys(ACTIONS)) {
  await skipTo(page, 'Your underlined roles')
  for (const name of names) {
    if (await page.eval(n => !!document.querySelector(`.offers [aria-label="Add ${n}"]`), name)) await page.click('.offers .chip', `Add ${name}`)
    else {
      await type(page, 'Add a role', name)
      await page.click('.sheet .pill', 'Add')
    }
  }
}
async function toPlan(page) {
  await launch(page)
  await start(page)
  await phase(page, 'Build up energy')
  await page.click('.player .pill', 'Skip to Get a journal and pen')
  await page.click('.act-row .btn', 'I’m ready')
  await phase(page, 'Last week')
  await chooseRoles(page)
  await page.click('.sheet .btn', 'Continue')
  await phase(page, 'Brother · 1 of 3')
  await skipTo(page, 'Give each action a place this week')
}
const fillPlan = async page => { for (const [role, action] of Object.entries(ACTIONS)) await type(page, `One action this week as ${role}`, action) }
const saveWeek = page => page.click('.review .btn', 'Save week')

describe('weekly planning in a browser', {skip, concurrency: 4}, () => {
  useChrome()

  for (const [size, theme] of [[PHONE, 'dark'], [[360, 640], 'light'], [[375, 667], 'dark'], [DESKTOP, 'light']]) {
    it(`the launch view fits one screen at ${size.join(' x ')} in ${theme}`, async t => {
      const page = await visit(t, {size, scripts: [`localStorage.setItem('daily-matrix-look', '${theme}')`]})
      await launch(page)
      await page.until('sound ready', () => !document.querySelector('.launch .btn.white').disabled)
      const look = await page.eval(() => {
        const stage = document.querySelector('.stage')
        const buttons = [...document.querySelectorAll('.planner button, .planner input, .planner select')].filter(b => b.checkVisibility())
        return {
          over: stage.scrollHeight - stage.clientHeight, wide: Math.max(0, stage.scrollWidth - stage.clientWidth), text: stage.innerText,
          small: buttons.filter(b => Math.round(b.getBoundingClientRect().height) < 44).map(b => b.textContent),
          nameless: buttons.filter(b => !(b.getAttribute('aria-label') || b.textContent).trim()).length,
          pressed: document.querySelector('.week-pick[aria-pressed=true]').textContent, ink: getComputedStyle(document.querySelector('.launch h1')).color,
        }
      })
      assert.deepEqual([look.over, look.wide, look.small, look.nameless], [0, 0, [], 0])
      assert.match(look.text, /10 minutes.*Full session.*41–49 minutes, with a journal and pen/s)
      assert.ok(look.pressed.includes(weekLabel(WEEK)))
      assert.equal(look.ink, 'rgb(255, 255, 255)', 'planning is always at night')
      assert.equal(await page.eval(() => tape.length + said.length), 0, 'silent until you ask')
      await page.click('.launch .pill', 'Hear the voice')
      await page.until('the narrator over the meditation music', () => said.includes('Rest your hands.') && tape.some(x => x.on === 'focus'))
    })
  }

  it('a first week from Start to the board', async t => {
    const page = await visit(t)
    const before = await page.saved()
    await launch(page)
    await start(page)
    await page.has('.say', 'Stand up. Jump, dance')
    await page.until('energy started', () => window.tape.length === 1)
    const [first] = await page.eval(() => tape)
    assert.deepEqual([first.on, first.from, first.state], ['energy', 0, 'running'])
    assert.ok(Math.abs(first.seconds - 30) < 0.1, `${first.seconds} s of music`)
    assert.equal(await page.eval(() => said.filter(x => /journal|eyes/.test(x)).length), 0)
    await page.click('.player .pill', 'Skip to Get a journal and pen')
    await page.until('energy stopped', () => tape.some(x => x.off === 'energy'))
    await page.has('.say', 'Tap “I’m ready”')
    await new Promise(resolve => setTimeout(resolve, 2500))
    assert.equal(await page.eval(() => document.querySelector('.phase').textContent), 'Get a journal and pen')
    assert.equal(await page.eval(() => tape.some(x => x.on === 'focus')), false, 'waiting never starts the meditation')
    assert.equal(await page.eval(() => document.querySelector('.left').textContent), '')
    await page.click('.act-row .btn', 'I’m ready')
    await page.until('focus tone', () => window.tape.at(-1).on === 'focus')
    await page.until('first run words', () => said.some(x => x.startsWith('Bring to mind what mattered most to you last week')))

    await chooseRoles(page, ['Brother', 'Role A'])
    await page.click('.sheet .btn', 'Continue')
    await page.has('.sheet .err', 'at least three')
    await type(page, 'Add a role', 'brother ')
    await page.click('.sheet .pill', 'Add')
    await page.has('.sheet .err', 'already on your list')
    await type(page, 'Add a role', 'role b')
    await press(page, 'Enter')
    await page.eval(() => document.querySelector('[aria-label="Add a role"]').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
    await page.has('.picked li:nth-child(3)', 'Role B')
    await page.click('.picked button', 'Move Role B up')
    await page.has('.picked li:nth-child(2)', 'Role B')
    await page.click('.picked button', 'Move Role B down')
    await page.click('.sheet .btn', 'Continue')
    await phase(page, 'Brother · 1 of 3')
    await page.until('role spoken', () => said.some(x => x === 'Brother.'))
    await skipTo(page, 'Role A · 2 of 3')
    await skipTo(page, 'Role B · 3 of 3')
    await skipTo(page, 'Give each action a place this week')
    assert.deepEqual(await page.saved(), before, 'nothing is saved yet')

    await saveWeek(page)
    await page.has('.commit-row:nth-child(1) .err', 'Write one action for Brother.')
    await fillPlan(page)
    await pick(page, 'Day for Role A', await page.eval(() => document.querySelector('[aria-label="Day for Role A"]').options[1].value))
    await pick(page, 'Start time for Role A', '16:00')
    await type(page, 'What this is part of, for Role A', 'Qualify for the program')
    await pick(page, 'How long that takes, for Role A', 'year')
    page.state.delay = 1500
    await page.eval(() => { const b = [...document.querySelectorAll('.review .btn')].at(-1); b.click(); b.click(); b.click() })
    await page.until('saving', () => [...document.querySelectorAll('.review .btn')].at(-1).textContent === 'Saving…')
    assert.equal(await page.eval(() => said.some(x => x.startsWith('Your week is saved'))), false, 'says nothing until the save is confirmed')
    await phase(page, 'Your week')
    page.state.delay = 0
    const store = await page.saved()
    assert.equal(store.tasks.length, before.tasks.length + 3, 'three clicks, one save')
    assert.deepEqual(store.priorities, before.priorities)
    assert.deepEqual(store.roles.map(r => r.name), [...before.roles.map(r => r.name), 'Brother'])
    const {items} = store.weeklyPlans[WEEK]
    assert.deepEqual(items.map(i => [i.role, i.action]), Object.entries(ACTIONS))
    assert.deepEqual([items[1].time, items[1].ambition, items[1].horizon], ['16:00', 'Qualify for the program', 'year'])
    assert.doesNotMatch(JSON.stringify(store), /elapsed|"phase"|Close your eyes|focus-loop/, 'no timers or script in the board data')

    await page.until('briefing', () => said.some(x => x === 'Your week is saved.'))
    await page.has('.say', 'Brother. Call Sam for twenty minutes')
    assert.ok(!(await page.eval(() => said.join(' '))).includes('Sam'), 'your own words are shown, never spoken')
    await skipTo(page, 'Five minutes to breathe')
    await skipTo(page, 'Your week is ready')
    await page.until('tone gone before the last bell', () => tape.at(-1).bell && tape.at(-2).off === 'focus' && tape.at(-1).at - tape.at(-2).at > 3500)
    await page.click('.act-row .btn', 'View my week')
    await page.until('closed', () => !document.querySelector('.planner') && !document.querySelector('#app').inert)
    assert.equal(await page.eval(() => document.activeElement.closest('.week-list')?.dataset.week), WEEK)
    assert.equal(await page.eval(() => sessionStorage.length), 0, 'the draft is gone')
    assert.equal(await page.eval(() => overlap), false, 'one voice at a time')

    // One task, two places.
    await page.has('#week-card .commit:nth-child(1)', 'Brother')
    await page.has('#week-card .commit:nth-child(2) .why', '4:00 PM')
    await page.has('#q2', 'Call Sam for twenty minutes')
    await page.click('#week-card input', 'Done: Call Sam for twenty minutes')
    await page.until('done in both', () => document.querySelector('[data-id="call-sam-for-twenty-minutes"]').classList.contains('done') && document.querySelector('.commit').classList.contains('done'))
    await page.settle()
    let now = await page.saved()
    assert.equal(now.completedTasks.filter(x => x.title === ACTIONS.Brother).length, 1)
    await page.click('[data-id="call-sam-for-twenty-minutes"] input')
    await page.until('open in both', () => !document.querySelector('.commit').classList.contains('done'))
    await page.settle()
    now = await page.saved()
    assert.equal(now.completedTasks.filter(x => x.title === ACTIONS.Brother).length, 0)
    await page.openTask('send-the-practice-schedule')
    await page.click('.btn', 'Remove this task')
    await page.has('#week-card .commit:nth-child(3)', 'No longer on your board')
    await page.reload()
    await page.has('#week-card .commit:nth-child(3)', 'Send the practice schedule')
  })

  it('the ten-minute plan skips the paper, saves the same week, and is remembered', async t => {
    const page = await visit(t, {store: {...fixture(), weeklyPlans: {[LAST]: record(['Alpha', 'Beta', 'Gamma'])}}})
    await launch(page)
    const chosen = () => document.querySelector('.lengths [aria-pressed=true] b').textContent
    assert.equal(await page.eval(chosen), 'Full session')
    await page.click('.week-pick b', '10 minutes')
    assert.equal(await page.eval(chosen), '10 minutes')
    await start(page)
    await phase(page, 'Last week')
    await page.has('.say', 'Alpha')
    await skipTo(page, 'Choose three roles')
    await page.has('.sheet', 'Three is plenty')
    await page.reload(() => page.has('.launch', 'You were at “Choose three roles”'))
    await page.click('.launch .btn', 'Resume')
    await phase(page, 'Choose three roles')
    for (const name of ['Role A', 'Role B', 'Role C']) await page.click('.offers .chip', `Add ${name}`)
    await page.click('.sheet .btn', 'Continue')
    await phase(page, 'Role A · 1 of 3')
    await skipTo(page, 'Role B · 2 of 3')
    await skipTo(page, 'Role C · 3 of 3')
    await skipTo(page, 'One action for each role')
    for (const role of ['Role A', 'Role B', 'Role C']) await type(page, `One action this week as ${role}`, `Do one thing as ${role}`)
    await saveWeek(page)
    await phase(page, 'Your week')
    await skipTo(page, 'Your week is ready')
    await page.click('.act-row .btn', 'View my week')
    await page.until('closed', () => !document.querySelector('.planner'))
    const {weeklyPlans, tasks} = await page.saved()
    assert.deepEqual(weeklyPlans[WEEK].items.map(i => [i.role, i.action]), ['Role A', 'Role B', 'Role C'].map(role => [role, `Do one thing as ${role}`]))
    assert.equal(tasks.filter(x => x.title.startsWith('Do one thing')).length, 3)
    assert.doesNotMatch(await page.eval(() => said.join(' ')), /\b(pen|journal)\b/i)
    await launch(page)
    assert.equal(await page.eval(chosen), '10 minutes')
  })

  it('reads back last week, and planning ahead calls it the week you’re finishing', async t => {
    const store = {...fixture(), weeklyPlans: {[LAST]: record(['Alpha', 'Beta', 'Gamma']), [WEEK]: record(['Delta', 'Epsilon', 'Zeta'])}}
    const page = await visit(t, {store})
    await page.has('#week-card', 'Delta')
    await page.lacks('#week-card', 'Alpha')
    await page.click('#plan-btn')
    await page.click('.opening .btn', 'Begin')
    await page.click('.span b', 'This week')
    await page.has('.launch', 'already has a plan')
    await page.click('.week-pick b', 'Next week')
    await page.until('next week chosen', x => document.querySelector('.week-pick[aria-pressed=true]').textContent.includes(x), weekLabel(NEXT))
    await start(page)
    await phase(page, 'Build up energy')
    await skipTo(page, 'Get a journal and pen')
    await page.click('.act-row .btn', 'I’m ready')
    await phase(page, 'The week you’re finishing')
    await page.until('told where to look', () => said.includes('Here’s what you chose for the week you’re finishing.') && said.includes('Open your eyes for a moment, and read them on the screen.'))
    for (const action of ['Delta', 'Epsilon', 'Zeta']) await page.until(action, x => document.querySelector('.say').textContent === x, action)
    await page.until('eyes closed again', () => said.includes('Now close your eyes again.'))
    assert.equal(await page.eval(() => said.some(x => /last week|is over/i.test(x))), false)
  })

  it('refreshing in a quiet minute comes back paused at the same second', async t => {
    const page = await visit(t)
    await launch(page)
    await start(page)
    await phase(page, 'Build up energy')
    await skipTo(page, 'Get a journal and pen')
    await page.click('.act-row .btn', 'I’m ready')
    await skipTo(page, 'The best moment')
    await page.until('the quiet has begun', () => /^0:4[0-3]$/.test(document.querySelector('.left').textContent))
    await page.reload()
    await phase(page, 'Weekly planning')
    await page.has('.launch', 'You were at “The best moment”')
    await page.has('.launch', weekLabel(WEEK))
    assert.equal(await page.eval(() => said.length + tape.length), 0, 'silent until you ask')
    await new Promise(resolve => setTimeout(resolve, 2000))
    await page.click('.launch .btn', 'Resume')
    await page.until('same place', () => /^0:(4\d|3[6-9])$/.test(document.querySelector('.left')?.textContent))
    assert.equal(await page.eval(() => said.length), 0, 'the words are not repeated inside the quiet')
    assert.deepEqual(await page.eval(() => tape.filter(x => x.on).map(x => x.on)), ['focus'])

    // Another app comes to the front.
    const hide = hidden => page.eval(h => {
      Object.defineProperty(document, 'hidden', {value: h, configurable: true})
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
    await hide(true)
    await page.has('.paused', 'paused right here')
    const left = await page.eval(() => document.querySelector('.left').textContent)
    await new Promise(resolve => setTimeout(resolve, 1500))
    await hide(false)
    assert.equal(await page.eval(() => document.querySelector('.left').textContent), left)
    await page.click('.act-row .btn', 'Resume')
    await page.until('running again', x => document.querySelector('.left').textContent !== x, left)

    await press(page, 'Escape')
    await page.has('.ask', 'Nothing is on your board yet')
    await page.click('.ask .pill', 'Leave')
    await page.until('closed', () => !document.querySelector('.planner'))
    await page.reload()
    assert.equal(await page.eval(() => !!document.querySelector('.planner')), false, 'leaving on purpose does not reopen it')
    await page.click('#plan-btn')
    await page.has('.launch .btn', 'Resume')
    await page.click('.launch .pill', 'Discard')
    await page.click('.launch .pill', 'Yes, discard it')
    await page.has('.launch .btn', 'Start')
    assert.equal(await page.eval(() => sessionStorage.length), 0)
    assert.equal((await page.saved()).weeklyPlans, undefined)
  })

  it('a failed save keeps the plan, and leaving during the rest keeps the week', async t => {
    const page = await visit(t, {size: PHONE})
    await toPlan(page)
    await fillPlan(page)
    page.state.failing = true
    await saveWeek(page)
    await page.has('.review .err', 'Your plan is still here')
    assert.equal(await page.eval(() => document.querySelector('.commit-row textarea').value), ACTIONS.Brother)
    assert.equal(await page.eval(() => said.some(x => x.startsWith('Your week is saved'))), false)
    assert.equal(await page.eval(() => document.querySelectorAll('#week-card .commit, [data-id="call-sam-for-twenty-minutes"]').length), 0, 'taken back off the board')
    await page.eval(() => { window.stale = true })
    await page.cdp('Page.reload')
    await page.until('refreshed', () => !window.stale && !!document.querySelector('.launch'))
    await page.click('.launch .btn', 'Resume')
    await phase(page, 'Give each action a place this week')
    assert.equal(await page.eval(() => document.querySelector('.commit-row textarea').value), ACTIONS.Brother, 'even after a refresh')
    page.state.failing = false
    await saveWeek(page)
    await phase(page, 'Your week')
    await skipTo(page, 'Five minutes to breathe')
    await page.until('resting', () => /^5:00|^4:5\d$/.test(document.querySelector('.left').textContent))
    const kept = await page.saved()
    await page.reload(() => phase(page, 'Weekly planning'))
    await page.has('.launch', 'Your week is saved. You were resting.')
    await page.click('.launch .btn', 'Resume')
    await page.until('still resting', () => /^4:5\d$/.test(document.querySelector('.left')?.textContent))
    assert.deepEqual(await page.saved(), kept, 'coming back writes nothing')
    await press(page, 'Escape')
    await page.has('.ask', 'Your week is already saved')
    await page.click('.ask .pill', 'End')
    await page.has('#week-card', ACTIONS.Brother)
    const store = await page.saved()
    assert.equal(store.weeklyPlans[WEEK].items.length, 3)
    assert.equal(store.tasks.filter(x => Object.values(ACTIONS).includes(x.title)).length, 3)
  })

  it('a week saved on another device is never overwritten without asking', async t => {
    const page = await visit(t)
    await toPlan(page)
    await fillPlan(page)
    const other = {...await page.saved(), weeklyPlans: {[WEEK]: record(['Theirs one', 'Theirs two', 'Theirs three'])}}
    other.ideas = [...other.ideas, {id: 'idea-elsewhere', text: 'Written on the phone'}]
    await writeFile(page.file, JSON.stringify(other))
    await saveWeek(page)
    await page.has('.clash', 'also saved somewhere else')
    await page.has('.clash', 'Theirs two')
    assert.deepEqual((await page.saved()).weeklyPlans[WEEK].items.map(i => i.action), ['Theirs one', 'Theirs two', 'Theirs three'])
    assert.equal(await page.eval(() => document.querySelector('.commit-row textarea').value), ACTIONS.Brother)
    await saveWeek(page)
    await page.has('.review .err', 'Choose which plan to keep')
    await page.click('.clash .pill', 'Use mine instead')
    await page.has('.note-box', 'Coming off this week')
    await page.has('.note-box', 'Theirs three')
    await saveWeek(page)
    await phase(page, 'Your week')
    const store = await page.saved()
    assert.deepEqual(store.weeklyPlans[WEEK].items.map(i => i.action), Object.values(ACTIONS))
    assert.ok(store.ideas.some(i => i.id === 'idea-elsewhere'), 'unrelated edits are kept')
    assert.equal(store.tasks.filter(x => x.title === ACTIONS.Brother).length, 1)
  })

  it('a sign-in that runs out mid-plan loses nothing', async t => {
    const page = await visit(t, {password: PASSWORD})
    const signIn = async () => {
      await page.until('gate', () => !document.querySelector('#gate').hidden)
      await page.fill('#pw', PASSWORD)
      await page.submit('#login')
    }
    await signIn()
    await page.ready()
    await toPlan(page)
    await fillPlan(page)
    await page.cdp('Network.clearBrowserCookies')
    await saveWeek(page)
    await page.until('asked to sign in, with nothing in the way', () => !document.querySelector('#gate').hidden && !document.querySelector('.planner'))
    await signIn()
    await page.click('.launch .btn', 'Resume')
    await phase(page, 'Give each action a place this week')
    assert.equal(await page.eval(() => document.querySelector('.commit-row textarea').value), ACTIONS.Brother)
    await saveWeek(page)
    await phase(page, 'Your week')
    assert.equal((await page.saved()).tasks.filter(x => x.title === ACTIONS.Brother).length, 1)
    await press(page, 'Escape')
    await page.click('.ask .pill', 'End')

    await launch(page)
    await start(page)
    await phase(page, 'Build up energy')
    await press(page, 'Escape')
    await page.click('.ask .pill', 'Leave')
    assert.equal(await page.eval(() => sessionStorage.length), 1)
    await page.signOut()
    await page.until('signed out', () => !document.querySelector('#gate')?.hidden && document.querySelector('#app').hidden)
    assert.equal(await page.eval(() => sessionStorage.length), 0, 'signing out clears the draft')
  })

  it('says so when music or a voice is missing, and going without is your choice', async t => {
    const page = await visit(t, {scripts: [`window.noVoice = true; window.noMusic = true; { const real = fetch; fetch = (url, ...a) => window.noMusic && String(url).includes('/audio/') ? Promise.resolve(new Response('', {status: 404})) : real(url, ...a) }`]})
    await launch(page)
    await page.has('.launch-note', 'The music did not load.')
    await page.has('.launch-note', 'The narrator did not load.')
    assert.equal(await page.eval(() => document.querySelector('.launch .btn.white').disabled), true)
    await page.click('.launch-note .pill', 'Go without music')
    await page.lacks('.launch-note', 'The music did not load')
    assert.equal(await page.eval(() => document.querySelector('.launch .btn.white').disabled), true, 'the voice is a separate choice')
    await page.click('.launch-note .pill', 'Read it on screen')
    await page.has('.launch-note', 'the words wait on screen')
    await start(page)
    await page.has('.say', 'Stand up.')
    await page.until('the clock runs', () => /^0:2\d$/.test(document.querySelector('.left').textContent))
    assert.equal(await page.eval(() => said.length + tape.length), 0)
    await page.click('.player .pill', 'Skip to Get a journal and pen')
    await page.has('.say', 'Take a seat')
    await new Promise(resolve => setTimeout(resolve, 1500))
    await page.has('.say', 'Take a seat')
    await page.click('.act-row .btn', 'I’m ready')
    await phase(page, 'Last week')
    await page.has('.say', 'Rest your hands')
  })

  it('the voice sample never gets in the way of the session, and settings keep a pause paused', async t => {
    const page = await visit(t)
    await launch(page)
    await page.eval(() => { window.slowVoice = true })
    await page.click('.launch .pill', 'Hear the voice')
    await page.until('sample playing', () => said.length > 0)
    await page.eval(() => { window.slowVoice = false })
    await start(page)
    await page.until('straight into the session', () => said.some(x => x === 'Move however feels natural.'))
    assert.equal(await page.eval(() => !!document.querySelector('.paused')), false)
    await skipTo(page, 'Get a journal and pen')
    await page.click('.act-row .btn', 'I’m ready')
    await phase(page, 'Last week')
    await page.click('.player .pill', 'Pause')
    await page.click('.player .pill', 'Sound')
    const lines = await page.eval(() => said.length)
    await page.eval(() => { const m = document.querySelector('[aria-label="Meditation music"]'); m.value = 'bowls'; m.dispatchEvent(new Event('change')) })
    await page.until('the other music takes over', () => tape.filter(x => x.on === 'focus').length === 2 && tape.some(x => x.off === 'focus'))
    await page.click('.settings .pill', 'Hear them together')
    await page.until('sample heard', n => said.length > n, lines)
    await page.eval(() => { const m = document.querySelector('[aria-label="Music volume"]'); m.value = 0.3; m.dispatchEvent(new Event('input')) })
    await page.click('.settings .btn', 'Done')
    await page.has('.paused', 'Paused.')
    const count = await page.eval(() => said.length)
    await new Promise(resolve => setTimeout(resolve, 900))
    assert.equal(await page.eval(() => said.length), count, 'still paused')
    assert.deepEqual(await page.eval(() => { const {music, bed} = JSON.parse(localStorage.getItem('daily-matrix-sound')); return [music, bed] }), [0.3, 'bowls'])
    await page.click('.act-row .btn', 'Resume')
    await page.until('goes on', n => said.length > n, count)
    assert.equal(await page.eval(() => overlap), false)
  })

  it('a narrator that stops loading pauses the session and offers a way on', async t => {
    const page = await visit(t)
    await launch(page)
    await start(page)
    await phase(page, 'Build up energy')
    await page.eval(() => { window.noVoice = true }) // what is already here still plays; the rest cannot be fetched
    await skipTo(page, 'Get a journal and pen')
    await page.click('.act-row .btn', 'I’m ready')
    await page.has('.paused', 'The narrator could not load the next line')
    await page.click('.act-row .btn', 'Try again')
    await page.has('.paused', 'The narrator could not load the next line')
    await page.click('.act-row .pill', 'Read it on screen')
    await page.has('.say', 'Bring to mind')
    await page.until('moving', () => !document.querySelector('.paused'))
  })

  it('edits a saved week: links a task, changes only what you tick, and shows what comes off', async t => {
    const store = fixture()
    store.tasks.push({id: 'math-homework', title: 'Math homework', due: inDays(1), important: false, role: 'role-b', area: 'other', project: '', reason: '', done: false, doneOn: null, doneQuadrant: null, createdAt: ''})
    const items = [['role-a', 'Role A', 'draft-budget', 'Draft the budget'], ['role-b', 'Role B', 'plan-hike', 'Plan the hike'], ['role-c', 'Role C', 'gone', 'An old promise']]
    store.weeklyPlans = {[WEEK]: {savedAt: '2026-12-01T00:00:00.000Z', items: items.map(([roleId, role, taskId, action]) => ({roleId, role, taskId, action}))}}
    const page = await visit(t, {store, size: PHONE})
    await page.click('#week-card .btn', `Edit the plan for ${weekLabel(WEEK)}`)
    await phase(page, 'Edit your week')
    assert.equal(await page.eval(() => said.length + tape.length), 0, 'editing is quiet')
    await page.has('.note-box', 'An old promise')
    await type(page, 'One action this week as Role A', 'Finish problems one to twenty')
    await page.click('.link-line .btn-link', 'Unlink ' + store.tasks.find(x => x.id === 'draft-budget').title + ' from Role A')
    await pick(page, 'Use a task you already have for Role A', 'math-homework')
    await page.has('.commit-row:nth-child(1) .link-line', 'Uses your task “Math homework”')
    await page.has('.commit-row:nth-child(1) .agree', 'Move it from Role B to Role A')
    await page.eval(() => [...document.querySelectorAll('.agree')].find(l => l.textContent.includes('important')).querySelector('input').click())
    assert.equal(await page.eval(() => [...document.querySelector('[aria-label="Use a task you already have for Role C"]').options].some(o => o.value === 'math-homework')), false, 'one task, one role')
    await type(page, 'One action this week as Role C', store.tasks[0].title)
    await saveWeek(page)
    await page.has('.commit-row:nth-child(3) .err', 'already on your board')
    await page.click('.commit-row:nth-child(3) .btn-link', `Use ${store.tasks[0].title} for Role C`)
    await saveWeek(page)
    await page.until('back on the board', () => !document.querySelector('.planner'))
    const now = await page.saved()
    assert.equal(now.tasks.length, store.tasks.length, 'nothing was added')
    const task = now.tasks.find(x => x.id === 'math-homework')
    assert.deepEqual([task.title, task.role, task.important, task.due], ['Math homework', 'role-b', true, inDays(1)])
    assert.ok(now.tasks.some(x => x.id === 'draft-budget'))
    assert.deepEqual(now.weeklyPlans[WEEK].items.map(i => [i.taskId, i.action]), [['math-homework', 'Finish problems one to twenty'], ['plan-hike', 'Plan the hike'], [store.tasks[0].id, store.tasks[0].title]])
    await page.has('#week-card .commit:nth-child(1) .why', 'Task: Math homework')
  })

  // A made-up board on a Sunday morning, with a few things missing from the week before.
  const HABITS = [
    {id: 'stretch', name: 'Stretching', role: '', area: '', priority: ''},
    {id: 'bed', name: 'In bed on time', noun: 'Nights', schedule: {'2027-05-01': {every: 'day', log: 'next'}},
      sleep: {deadlines: {'2027-05-01': '22:15'}, goals: {'2027-05-10': {to: '2027-06-08', nights: 20, hours: 8}}}},
    {id: 'run', name: 'Running', noun: 'Runs', schedule: {'2027-05-01': {every: 'week', times: 3}}},
  ]
  const lastWeek = () => {
    const store = {...fixture(), habits: structuredClone(HABITS), habitlog: {}}
    const day = n => isoDay(addDays(parseDay('2027-05-16'), n))
    for (const n of [0, 1, 2, 3, 4]) setMark(store, 'bed', day(n), n !== 3)
    for (const n of [1, 3]) setMark(store, 'run', day(n), true)
    for (const n of [0, 1, 2, 3, 4, 5, 6]) setMark(store, 'stretch', day(n), true)
    return store
  }
  const onSunday = {scripts: [startAt('2027-05-23T15:00:00Z')]}
  const counts = () => [...document.querySelectorAll('.recap .habit[data-habit]')].map(el => [el.dataset.habit, el.querySelector('.hn b').textContent, el.querySelector('.gaps').textContent])

  it('both lengths open with the same count of last week, and correcting it keeps one answer a night', async t => {
    const seen = []
    for (const [length, first] of [['10 minutes', 'Last week'], ['Full session', 'Build up energy']]) {
      const page = await visit(t, {store: lastWeek(), size: length === '10 minutes' ? PHONE : DESKTOP, ...onSunday})
      await launch(page)
      await page.click('.week-pick b', length)
      await page.click('.launch .btn', 'Start')
      await phase(page, 'How last week went')
      await page.has('.look-back .eyebrow', weekLabel('2027-05-16'))
      const before = await page.eval(counts)
      seen.push(before)
      assert.deepEqual(before, [['stretch', '7 of 7', 'Nothing missing.'], ['bed', '4 of 7', 'Missed Wed. Not logged Fri, Sat.'], ['run', '2 of 3', '1 short of the goal.']])
      const line = () => document.querySelector('[aria-label="Text to copy"]').value
      assert.equal(await page.eval(line), 'Nights 4/7. Runs 2. Win ___. Fixing ___.')
      assert.equal(await page.eval(() => said.length + tape.length), 0, 'no narration yet')
      assert.equal(await page.eval(() => { const s = document.querySelector('.stage'); return s.scrollWidth - s.clientWidth }), 0)

      const saturday = '.recap [data-k="bed:2027-05-22"]'
      for (const now of ['5 of 7', '4 of 7', '4 of 7', '5 of 7']) { // kept, missed, unknown, kept
        await page.click(saturday)
        await page.has('.recap [data-habit="bed"] .hn b', now)
      }
      await page.click('.recap [data-k="run:2027-05-22"]')
      await page.has('.recap [data-habit="run"]', 'Goal met.')
      assert.equal(await page.eval(line), 'Nights 5/7. Runs 3. Win ___. Fixing ___.')
      await page.settle()
      const {habitlog} = await page.saved()
      assert.deepEqual(Object.entries(habitlog).filter(([, e]) => 'bed' in e.done).map(([iso, e]) => [iso.slice(-2), e.done.bed]),
        [['16', true], ['17', true], ['18', true], ['19', false], ['20', true], ['22', true]])
      await page.click('.look-back .btn', 'Continue')
      await phase(page, first)
    }
    assert.deepEqual(seen[0], seen[1])
  })

  it('a win and an if-then plan join the line, which is yours to edit and is only ever copied', async t => {
    const page = await visit(t, {store: lastWeek(), scripts: [...onSunday.scripts, `window.copied = []; window.sent = []; navigator.clipboard.writeText = async text => { copied.push(text) }
      { const real = fetch; fetch = (url, o) => { if (o?.method) sent.push(String(url)); return real(url, o) } }`]})
    const line = () => document.querySelector('[aria-label="Text to copy"]').value
    const write = (label, text) => page.eval((l, v) => {
      const el = document.querySelector(`.look-back [aria-label="${l}"]`)
      el.focus()
      el.value = v
      el.dispatchEvent(new Event('input', {bubbles: true}))
      el.dispatchEvent(new Event('change', {bubbles: true}))
    }, label, text)
    await launch(page)
    await page.click('.launch .btn', 'Start')
    await phase(page, 'How last week went')
    await write('One win', 'Finished the draft')
    await write('Next week’s hardest moment, as an if-then plan', 'If it rains, then I run inside')
    const own = 'Nights 4/7. Runs 2. Win Finished the draft. Fixing If it rains, then I run inside.'
    assert.equal(await page.eval(line), own)
    await page.click('.look-back .pill', 'Copy')
    await page.has('.look-back', 'Copied.')
    await write('Text to copy', 'My own words')
    await page.click('.recap [data-k="bed:2027-05-22"]')
    await page.has('.recap [data-habit="bed"] .hn b', '5 of 7')
    assert.equal(await page.eval(line), 'My own words', 'a correction never overwrites what you typed')
    await page.click('.look-back .pill', 'Copy')
    await page.click('.look-back .pill', 'Use the numbers again')
    assert.equal(await page.eval(line), own.replace('4/7', '5/7'))
    await page.settle()
    assert.deepEqual(await page.eval(() => [copied, [...new Set(sent)]]), [[own, 'My own words'], ['/api/store']], 'nothing goes anywhere but the board')
    assert.deepEqual((await page.saved()).weeklyReviews, {'2027-05-16': {win: 'Finished the draft', fix: 'If it rains, then I run inside'}})

    // Refreshing comes back to the same screen. Leaving and opening it from the Habits room shows the same words.
    await page.reload(() => page.has('.launch', 'You were looking back at last week.'))
    await page.click('.launch .btn', 'Resume')
    await phase(page, 'How last week went')
    await press(page, 'Escape')
    await page.has('.ask', 'Last week’s corrections are saved.')
    await page.click('.ask .pill', 'Leave')
    await page.until('closed', () => !document.querySelector('.planner'))
    await page.enter('habits')
    await page.click('[data-k="last-week"]')
    await phase(page, 'How last week went')
    assert.equal(await page.eval(line), own.replace('4/7', '5/7'))
    await write('One win', 'Something newer')
    await page.click('.look-back .btn', 'Done')
    await page.until('back in the room', () => !document.querySelector('.planner') && !document.querySelector('.room[data-room="habits"]').hidden)
    await page.click('.home-btn')
    await page.click('#plan-btn')
    await page.click('.launch .btn', 'Resume')
    await phase(page, 'How last week went')
    assert.equal(await page.eval(() => document.querySelector('.look-back [aria-label="One win"]').value), 'Something newer', 'an older draft never wins')
  })

  it('works from the keyboard and names everything for a screen reader', async t => {
    const page = await visit(t)
    await launch(page)
    await page.until('ready', () => !document.querySelector('.launch .btn.white').disabled)
    const stops = []
    const tab = async () => {
      for (const kind of ['keyDown', 'keyUp']) await page.cdp('Input.dispatchKeyEvent', {type: kind, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9})
      stops.push(await page.eval(() => (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent).trim()))
    }
    await page.eval(() => document.querySelector('.week-pick').focus())
    for (let i = 0; i < 8; i++) await tab()
    assert.deepEqual(stops, [`Next week, ${weekLabel(NEXT)}`, '10 minutes: Three roles, one action each', 'Full session: 41–49 minutes, with a journal and pen',
      'Hear the voice', 'Sound', 'Start', 'Leave planning', `This week, ${weekLabel(WEEK)}`], 'in reading order, and it stays inside')
    await start(page)
    await phase(page, 'Build up energy')
    assert.equal(await page.eval(() => document.activeElement.textContent), 'Pause')
    await press(page, 'ArrowRight')
    await phase(page, 'Get a journal and pen')
    await page.until('focus on the way forward', () => document.activeElement.textContent === 'I’m ready')
    await page.eval(() => document.activeElement.blur())
    await press(page, ' ')
    await page.has('.paused', 'Paused.')
    await page.click('.act-row .btn', 'Resume')
    await page.click('.act-row .btn', 'I’m ready')
    await chooseRoles(page)
    const named = () => {
      const all = [...document.querySelectorAll('.planner :is(button, input, select, textarea, summary)')].filter(e => e.checkVisibility())
      const name = e => (e.getAttribute('aria-label') || e.textContent || e.closest('label')?.textContent || '').trim()
      const names = all.map(name)
      return {
        blank: names.filter(n => !n).length, repeated: names.filter((n, i) => names.indexOf(n) !== i),
        small: all.filter(e => Math.round(e.getBoundingClientRect().height) < 44 && e.type !== 'checkbox' && !e.matches('.inline')).map(name),
        dialog: document.querySelector('.planner').getAttribute('aria-modal'), headings: document.querySelectorAll('.planner h1').length,
      }
    }
    assert.deepEqual(await page.eval(named), {blank: 0, repeated: [], small: [], dialog: 'true', headings: 1})
    await page.click('.sheet .btn', 'Continue')
    await skipTo(page, 'Give each action a place this week')
    const plan = await page.eval(named)
    assert.deepEqual([plan.blank, plan.small, plan.headings], [0, [], 1])
    assert.deepEqual([...new Set(plan.repeated)], ['Part of something bigger?'])
  })
})
