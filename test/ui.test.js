// The board, the demo, and planning a month, quarter or year.
import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {fileURLToPath} from 'node:url'
import {denverISODate, quarterlyHeading, todayDenver} from '../lib/logic.js'
import {DESKTOP, PASSWORD, PHONE, inDays, open, raw, skip, startAt, useChrome} from '../test-support/browser.js'

const PHOTO = fileURLToPath(new URL('../public/icon-512.png', import.meta.url))
const ROOMS = ['ideas', 'habits', 'priorities', 'roles', 'quarterly', 'goals', 'mission', 'accomplished', 'vision', 'bucket']
const AREAS = ['physical', 'spiritual', 'financial', 'relational', 'individual', 'other']

describe('board in a browser', {skip, concurrency: 4}, () => {
  useChrome()

  it('stays behind the password, and edits survive a reload', async t => {
    const page = await open(t, {password: PASSWORD})
    await page.until('gate', () => !document.querySelector('#gate').hidden && !document.querySelector('#login').hidden)
    assert.doesNotMatch(await page.eval(() => document.documentElement.outerHTML), /Renew library card/)
    await page.fill('#pw', 'wrong password!')
    await page.submit('#login')
    await page.has('#gate-err', "That password doesn't match.")
    await page.fill('#pw', PASSWORD)
    await page.submit('#login')
    await page.ready()

    await page.fill('#t-title', 'Call the plumber')
    await page.fill('#t-due', denverISODate())
    await page.submit('#add')
    await page.has('#q1 .task', 'Call the plumber')
    await page.reload()
    await page.has('#q1 .task', 'Call the plumber')
    await page.signOut()
    await page.until('signed out', () => !document.querySelector('#gate').hidden)
  })

  it('files tasks by date and importance, and counts finished ones', async t => {
    const page = await open(t)
    for (const [title, due] of [['Soon', inDays(2)], ['Later', inDays(5)], ['Someday', '']]) {
      await page.fill('#t-title', title)
      await page.fill('#t-due', due)
      await page.submit('#add')
    }
    await page.has('#q1', 'Soon')
    await page.has('#q2', 'Later')
    await page.until('undated last', () => [...document.querySelectorAll('#q2 .tt')].at(-1).textContent.startsWith('Someday'))
    await page.openTask('someday')
    await page.click('.choice', 'Not really')
    await page.has('#q4', 'Someday')
    await page.has('#sheet .card .where', 'Drop')
    await page.has('#sheet .card .why', 'Marked not important by you')
    await page.closeTask()
    await page.click('[data-id="later"] input')
    await page.until('struck through', () => document.querySelector('[data-id="later"]').classList.contains('done'))
    await page.openTask('later')
    await page.click('[data-k="sheet:open:Role"]')
    await page.click('.choice', 'Role A')
    await page.has('[data-k="sheet:open:Role"]', 'Role A')
    await page.closeTask()
    await page.settle()
    const store = await page.saved()
    const later = store.tasks.find(x => x.id === 'later')
    assert.deepEqual([later.done, later.doneOn, later.doneQuadrant, later.role], [true, denverISODate(), 2, 'role-a'])
    assert.deepEqual(store.completedTasks[0], {title: 'Later', doneOn: denverISODate(), doneQuadrant: 2})
    await page.click('[data-id="later"] input')
    await page.settle()
    await page.until('reopened', () => !document.querySelector('[data-id="later"]').classList.contains('done'))
    await page.settle()
    assert.ok(!(await page.saved()).completedTasks.some(x => x.title === 'Later'))
  })

  it('keeps a new task when you keep tapping during slow saves', async t => {
    const page = await open(t)
    page.state.delay = 200
    await page.fill('#t-title', 'Quick hands')
    await page.submit('#add')
    await page.openTask('quick-hands')
    await page.click('[data-k="sheet:open:Life area"]')
    for (let i = 0; i < 16; i++) {
      await page.click(`[data-k="sheet:Life area:${AREAS[i % 6]}"]`)
      await new Promise(resolve => setTimeout(resolve, 130))
    }
    await page.settle()
    const task = (await page.saved()).tasks.find(x => x.id === 'quick-hands')
    assert.equal(task?.area, 'relational', 'the last of sixteen taps wins')
    assert.equal(await page.eval(() => document.querySelector('#t-title').value), '')
  })

  it('returns the text when a save fails', async t => {
    const page = await open(t)
    page.state.failing = true
    await page.fill('#t-title', 'Unlucky')
    await page.submit('#add')
    await page.has('#q2', 'Unlucky')
    await page.until('text returned', () => document.querySelector('#t-title').value === 'Unlucky')
    await page.lacks('#q2', 'Unlucky')
    await page.has('#status', 'Could not save')
    await page.enter('bucket')
    const seen = () => { const r = document.querySelector('#status').getBoundingClientRect(); return document.querySelector('#status').checkVisibility({visibilityProperty: true}) && document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0]?.id !== '' && r.top >= 0 && r.width > 200 }
    await page.until('still told inside a room', seen)
    await page.click('.home-btn')
    page.state.failing = false
    await page.submit('#add')
    await page.settle()
    assert.equal((await page.saved()).tasks.filter(x => x.title === 'Unlucky').length, 1)
  })

  it('adds, edits, completes and deletes ideas and bucket items', async t => {
    const page = await open(t)
    await page.enter('ideas')
    await page.fill('#idea-text', 'First line\nsecond line')
    await page.submit('#idea-add')
    await page.has('.idea:first-child', 'second line')
    await page.click('.idea:first-child .icon', 'Edit idea')
    await page.fill('.idea .item-editor textarea', 'Better idea')
    await page.click('.idea .btn', 'Save')
    await page.has('.idea:first-child', 'Better idea')
    await page.click('.idea:nth-child(2) .icon', 'Delete idea')
    await page.lacks('.idea', 'borrowed books')

    await page.enter('bucket')
    await page.fill('#bucket-text', 'Learn to sail')
    await page.fill('#bucket-note', 'Small boat')
    await page.submit('#bucket-add')
    await page.has('.bucket-item:nth-child(2)', 'Small boat')
    await page.click('.bucket-item:nth-child(2) input')
    await page.has('.bucket-item.done', 'Done ')
    await page.click('.bucket-item:nth-child(1) .icon', 'Edit item')
    await page.fill('.bucket-item .item-editor input', 'See the southern lights')
    await page.click('.bucket-item .btn', 'Save')
    await page.reload()
    await page.has('.idea', 'Better idea')
    await page.has('.bucket-item', 'See the southern lights')
    await page.has('#bucket-count', '1 open, 2 total')
    await page.enter('bucket')
    await page.click('.bucket-item:nth-child(1) .icon', 'Delete item')
    await page.has('#bucket-count', '0 open, 1 total')
  })

  for (const size of [DESKTOP, PHONE]) {
    it(`goals, habits, roles and priorities work at ${size[0]} px`, async t => {
      const page = await open(t, {size})
      await page.enter('goals')
      await page.click('[data-k="peak:individual"]')
      await page.click('.btn', 'Edit Individual goals')
      await page.eval(() => { document.querySelector('.area .editor textarea').value = '1. Read 24 books\n- Learn chess' })
      await page.click('.area .btn', 'Save')
      await page.has('[data-area="individual"]', 'Learn chess')
      await page.click('.gcheck', 'Mark accomplished: Learn chess')
      await page.has('.win:first-child', 'Learn chess')
      await page.settle()
      const {goals, achieved} = await page.saved()
      assert.deepEqual(goals.individual.y1, [{text: 'Read 24 books', role: '', priority: 'Priority 1'}], 'tags survive an edit')
      assert.equal(achieved[0].area, 'individual')
      await page.enter('accomplished')
      await page.click('.btn', 'Reopen Learn chess')
      await page.has('[data-area="individual"]', 'Learn chess')

      await page.enter('habits')
      await page.click('[data-edit]', 'Edit habits')
      await page.fill('#habits-body textarea', 'reading\nEvening walk')
      await page.click('#habits-body .btn', 'Save')
      await page.has('.hn', 'Evening walk')
      await page.click('.cell.today:not(.on)')
      await page.has('.streak', '1 day')

      await page.enter('priorities')
      await page.click('[data-edit]', 'Edit priorities')
      await page.fill('#priorities-body textarea', 'Priority 2\nPriority 1')
      await page.click('#priorities-body .btn', 'Save')
      await page.has('.prio li:first-child', 'Priority 2')

      await page.enter('roles')
      await page.click('[data-edit]', 'Edit roles')
      await page.fill('#roles-body textarea', 'Role B\nCoach')
      await page.click('#roles-body .btn', 'Save')
      await page.click('.role .btn', 'Edit Coach')
      await page.fill('#roles-body textarea', '• Plan practice')
      await page.click('#roles-body .btn', 'Save')
      await page.eval(() => [...document.querySelectorAll('.send')].at(-1).click())
      await page.has('#q2', 'Plan practice')
      await page.has('.role:last-child .send', 'On matrix')

      await page.enter('mission')
      await page.click('[data-edit]', 'Edit mission')
      await page.fill('#mission-body textarea', 'New mission')
      await page.click('#mission-body .btn', 'Save')
      await page.reload()
      await page.has('.mission-text', 'New mission')
      const store = await page.saved()
      assert.deepEqual(store.habits.map(x => x.id), ['reading', 'evening-walk'])
      assert.deepEqual(store.roles.map(r => [r.id, r.items]), [['role-b', ['Draft quarterly budget']], ['coach', ['Plan practice']]])
      assert.equal(store.tasks.at(-1).role, 'coach')
    })
  }

  it('fits one screen, opens one group at a time, and keeps an editor through a save', async t => {
    const shapes = () => [...document.querySelectorAll('.q')].map(q => [q.dataset.shape, q.querySelector('.qbody').inert])
    const wide = await open(t)
    assert.deepEqual(await wide.eval(shapes), Array(4).fill(['open', false]), 'a desktop shows all four')
    assert.equal(await wide.eval(() => document.documentElement.scrollHeight <= innerHeight), true, 'a desktop never scrolls')

    const page = await open(t, {size: PHONE})
    assert.deepEqual(await page.eval(shapes), [['open', false], ['thin', true], ['flat', true], ['tiny', true]])
    assert.equal(await page.eval(() => document.documentElement.scrollHeight <= innerHeight), true, 'the whole day fits on a phone')
    assert.equal(await page.eval(() => document.documentElement.scrollWidth), PHONE[0], 'no sideways scrolling')
    await page.click('.q[data-q="3"]')
    await page.until('Delegate opened', () => document.querySelector('.q[data-q="3"]').dataset.shape === 'open')
    assert.equal(await page.eval(() => document.querySelectorAll('.q[data-shape="open"]').length), 1)
    await page.until('it has unfolded', () => document.querySelector('#q3 .task').offsetHeight >= 44)
    const small = await page.eval(() => [...document.querySelectorAll('#home button, #home .q, #home .task')]
      .filter(e => e.checkVisibility({visibilityProperty: true}) && !e.closest('[inert]'))
      .map(e => [e.id || e.className, e.offsetWidth, e.offsetHeight]).filter(([, w, h]) => w < 44 || h < 44))
    assert.deepEqual(small.filter(([name]) => name !== 'logo'), [], 'everything is big enough to touch')

    await page.enter('mission')
    await page.click('[data-edit]', 'Edit mission')
    await page.fill('#mission-body textarea', 'Half typed')
    await page.click('.home-btn')
    await page.fill('#t-title', 'Meanwhile')
    await page.submit('#add')
    await page.settle()
    assert.equal(await page.eval(() => document.querySelector('#mission-body textarea').value), 'Half typed')

    await page.enter('habits')
    const cells = await page.eval(() => [...document.querySelectorAll('.habit:nth-child(3) .cell')].map(el => el.offsetLeft >= 0 && el.offsetLeft + el.offsetWidth <= innerWidth))
    assert.deepEqual(cells, Array(7).fill(true), 'the whole week fits on a phone')
  })

  it('quarterly goals can be added, hit and restored into a deleted section', async t => {
    const page = await open(t, {size: PHONE})
    assert.equal(await page.eval(() => document.querySelector('#quarterly-title').textContent), quarterlyHeading())
    await page.enter('quarterly')
    await page.fill('#quarter-name', 'Health')
    await page.submit('#quarter-add')
    await page.has('.qcard:nth-child(2) h3', 'Health')
    await page.fill('.qcard:nth-child(2) .qgoal-add input', 'Sleep eight hours')
    await page.submit('.qcard:nth-child(2) .qgoal-add')
    await page.click('.gcheck', 'Hit: Sleep eight hours')
    await page.has('.win:first-child', 'Health, Quarterly')
    await page.click('.btn', 'Delete Health')
    await page.lacks('.qcard', 'Health')
    await page.enter('accomplished')
    await page.click('.btn', 'Reopen Sleep eight hours')
    await page.has('.qcard:nth-child(2)', 'Sleep eight hours')
    assert.equal(await page.text('.qcard:nth-child(2) h3'), 'Health')
    await page.enter('quarterly')
    await page.click('.btn', 'Rename Health')
    await page.fill('.qcard .editor input', 'Body')
    await page.click('.qcard .btn', 'Save')
    await page.reload()
    await page.has('.qcard h3', 'Body')
  })

  it('vision tiles: starters, photo upload, lightbox, edit, reorder, delete', async t => {
    const page = await open(t)
    const ids = () => [...document.querySelectorAll('.vision-tile')].map(el => el.dataset.id)
    assert.equal((await page.eval(ids)).length, 6)
    await page.enter('vision')

    await page.click('#vision-open')
    await page.fill('.vision-add [aria-label="Title"]', 'A photo')
    await page.submit('.vision-add')
    await page.has('.vision-error', 'Choose a photo to upload.')
    const {root} = await page.cdp('DOM.getDocument')
    const {nodeId} = await page.cdp('DOM.querySelector', {nodeId: root.nodeId, selector: '.vision-add .vision-file'})
    await page.cdp('DOM.setFileInputFiles', {nodeId, files: [PHOTO]})
    await page.submit('.vision-add')
    await page.has('.vision-tile:nth-child(7)', 'A photo')
    await page.until('form closed', () => !document.querySelector('.vision-add'))
    assert.match((await page.saved()).visionBoard[6].imageUrl, /^data:image\/jpeg;base64,/)
    await page.until('photo drawn', () => {
      const img = document.querySelector('.vision-tile img')
      img.scrollIntoView()
      return img.naturalWidth === 512
    })

    await page.click('#vision-open')
    await page.click('.vision-add .vision-kind', 'Image URL')
    await page.fill('.vision-add [aria-label="Title"]', 'Linked')
    await page.fill('.vision-add [type=url]', 'http://example.com/a.jpg')
    await page.submit('.vision-add')
    await page.has('.vision-error', 'Paste an https:// image URL.')
    await page.click('.vision-add .btn', 'Cancel')

    await page.click('[data-id="vision-health"] .icon', 'Move Health & Energy left')
    await page.until('moved', () => document.querySelector('.vision-tile').dataset.id === 'vision-health')
    await page.click('[data-id="vision-health"]')
    await page.has('#lightbox .hint', '1 of 7')
    await page.click('#lightbox .btn', 'Edit')
    await page.fill('#lightbox [aria-label="Title"]', 'Strong')
    await page.click('#lightbox .btn', 'Save')
    await page.has('#lightbox h3', 'Strong')
    await page.click('#lightbox .btn', 'Move right')
    await page.has('#lightbox .hint', '2 of 7')
    await page.settle()
    await page.eval(() => document.querySelector('#lightbox .btn').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})))
    await page.until('closed', () => document.querySelector('#lightbox').hidden)
    await page.click('[data-id="vision-focus"]')
    await page.click('#lightbox .btn', 'Delete')
    await page.reload()
    const after = await page.eval(ids)
    assert.equal(after[0], 'vision-health')
    assert.equal(after.length, 6)
    assert.ok(!after.includes('vision-focus'))
  })

  it('settings change the color and the light at once, keep them on this device, and touch no data', async t => {
    const page = await open(t)
    const before = JSON.stringify(await page.saved())
    const look = () => {
      const paint = q => getComputedStyle(document.querySelector(q)).backgroundColor
      return [document.documentElement.dataset.theme, document.documentElement.dataset.color, paint('.q[data-q="1"]'), paint('#add .btn'), paint('html'), document.querySelector('meta[name="theme-color"]').content]
    }
    assert.deepEqual(await page.eval(look), ['dark', 'orange', 'rgb(240, 83, 26)', 'rgb(240, 83, 26)', 'rgb(22, 22, 21)', '#161615'])
    await page.click('#settings-btn')
    assert.equal(await page.eval(() => document.querySelector('#app').inert), true)
    const fills = []
    for (const name of ['Orange', 'Yellow', 'Green', 'Blue', 'Plum', 'Titanium']) {
      await page.click('.swatch', name)
      await page.has('#color-name', name)
      assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.swatch[aria-pressed=true]')].map(el => el.title)), [name])
      await page.until('the panels follow', last => getComputedStyle(document.querySelector('.q[data-q="1"]')).backgroundColor !== last, fills.at(-1) ?? '')
      fills.push(await page.eval(() => getComputedStyle(document.querySelector('.q[data-q="1"]')).backgroundColor))
    }
    assert.equal(new Set(fills).size, 6, 'six different colors')
    await page.click('.swatch', 'Blue')
    await page.click('#settings .choice', 'Day')
    const chosen = ['light', 'blue', 'rgb(33, 82, 224)', 'rgb(33, 82, 224)', 'rgb(230, 228, 221)', '#E6E4DD']
    await page.until('blue by day', () => getComputedStyle(document.querySelector('.q[data-q="1"]')).backgroundColor === 'rgb(33, 82, 224)' && getComputedStyle(document.querySelector('#add .btn')).backgroundColor === 'rgb(33, 82, 224)')
    assert.deepEqual(await page.eval(look), chosen)
    await page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'})
    await page.until('closed', () => document.querySelector('#settings').hidden && !document.querySelector('#app').inert)
    assert.equal(await page.eval(() => document.activeElement.id), 'settings-btn')
    await page.reload()
    assert.deepEqual(await page.eval(look), chosen)
    assert.equal(JSON.stringify(await page.saved()), before, 'the look never touches the board')
    await page.click('#daynight')
    assert.equal(await page.eval(() => document.documentElement.dataset.theme), 'dark')
  })

  it('an iPhone widget key is made, shown once, replaced and revoked from Settings', async t => {
    for (const size of [DESKTOP, PHONE]) {
      const page = await open(t, {size, password: PASSWORD, scripts: ['window.confirm = () => true']})
      await page.until('gate', () => !document.querySelector('#gate')?.hidden && !document.querySelector('#login').hidden)
      await page.fill('#pw', PASSWORD)
      await page.submit('#login')
      await page.ready()
      const read = key => page.eval(k => fetch('/api/widgets/v1/personal', {headers: {Authorization: `Bearer ${k}`}}).then(r => r.status), key)
      const shown = () => page.eval(() => document.querySelector('.fresh input')?.value ?? null)
      await page.click('#settings-btn')
      await page.click('#widget-open')
      await page.until('the form', () => !!document.querySelector('#widget-device'))
      await page.fill('#widget-device', 'My iPhone')
      await page.submit('#widget-body form')
      await page.has('.fresh', 'Key for My iPhone')
      const first = await shown()
      assert.match(first, /^ts1_personal_[A-Za-z0-9_-]{43}$/)
      assert.equal(await read(first), 200)
      for (const device of ['iPad', 'Old iPhone', 'Work iPhone']) {
        await page.fill('#widget-device', device)
        await page.submit('#widget-body form')
        await page.has('.fresh', `Key for ${device}`)
      }
      const out = await page.eval(() => [...document.querySelectorAll('#settings button, #settings input')].filter(el => {
        el.scrollIntoView({block: 'nearest'})
        const box = el.getBoundingClientRect()
        return box.top < 0 || box.left < 0 || box.right > innerWidth || box.bottom > innerHeight
      }).map(el => el.textContent || el.id))
      assert.deepEqual(out, [], `every control can be reached at ${size}`)
      await page.click('.key .btn-link', 'Replace')
      await page.has('.fresh', 'Key for My iPhone')
      const second = await shown()
      assert.deepEqual([await read(first), await read(second)], [401, 200])
      await page.click('#settings-close')
      assert.equal(await page.eval(k => document.documentElement.outerHTML.includes(k) || JSON.stringify({...localStorage, ...sessionStorage}).includes(k), second.slice(13)), false, 'closing Settings forgets it')
      await page.click('#settings-btn')
      await page.click('#widget-open')
      await page.click('.key .btn-link', 'Revoke')
      await page.until('revoked', () => document.querySelectorAll('.key').length === 3)
      assert.equal(await read(second), 401)
    }
  })

  it('any day of the week fills its line, and the phone still never scrolls', async t => {
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      const page = await open(t, {size: PHONE, scripts: [`{const real = Date, jump = ${day} * 864e5; Date = class extends real { constructor(...a) { a.length ? super(...a) : super(real.now() + jump) } static now() { return real.now() + jump } }}`]})
      await page.eval(() => document.fonts.ready.then(() => new Promise(done => setTimeout(done, 300))))
      const [word, filled, extra] = await page.eval(() => {
        const letters = [...document.querySelectorAll('#headline span')]
        const line = document.querySelector('#headline').getBoundingClientRect()
        return [letters.map(l => l.textContent).join(''), letters.reduce((sum, l) => sum + l.getBoundingClientRect().width, 0) / line.width, document.documentElement.scrollHeight - innerHeight]
      })
      assert.ok(filled > 0.8 && filled < 1.01, `${word} fills ${filled}`)
      assert.ok(extra <= 0, `${word} makes the page ${extra}px too tall`)
    }
  })

  it('the habit grid is a Sunday to Saturday week you can step back through', async t => {
    const page = await open(t)
    await page.enter('habits')
    const row = () => [...document.querySelectorAll('[data-in].habit .cell')].slice(0, 7).map(el => [el.getAttribute('aria-label').split(', ')[1], el.disabled])
    const weekday = todayDenver().getDay()
    const now = await page.eval(row)
    assert.deepEqual(now.map(([, off]) => off), Array.from({length: 7}, (_, i) => i > weekday), 'days ahead are locked')
    await page.click('.week-bar .round', 'Earlier week')
    const last = await page.eval(row)
    assert.ok(last.every(([, off]) => !off))
    await page.eval(() => document.querySelectorAll('[data-in].habit .cell')[6].click())
    await page.settle()
    const saturday = inDays(-weekday - 1)
    assert.equal((await page.saved()).habitlog[saturday].done.reading, true, 'yesterday can still be filled in on a Sunday')
    await page.click('.week-bar .round', 'Later week')
    assert.deepEqual(await page.eval(row), now)
  })

  // Fill in one habit's schedule the way a person does: tap its chip, choose, save.
  const change = (page, label, value) => page.eval((l, v) => {
    const el = document.querySelector(`.habit-editor [aria-label="${l}"]`)
    el.value = v
    for (const kind of ['input', 'change']) el.dispatchEvent(new Event(kind, {bubbles: true}))
  }, label, value)
  const choose = (page, group, name) => page.click(`.habit-editor [aria-label="${group}"] button`, name)
  const openSchedule = async (page, id) => {
    await page.click(`[data-k="${id}:schedule"]`)
    await page.until('editor open', () => !!document.querySelector('.habit-editor'))
  }
  const saveSchedule = async page => {
    await page.click('.habit-editor .btn', 'Save')
    await page.until('editor closed', () => !document.querySelector('.habit-editor'))
  }
  const left = page => page.eval(() => document.querySelector('#s-habits b').textContent)

  for (const size of [DESKTOP, PHONE]) {
    it(`schedules, weekly goals and last night, set up from the app at ${size[0]} px`, async t => {
      const habits = ['Reading', 'Stretching', 'One call', 'In bed on time'].map((name, i) => ({id: ['reading', 'stretching', 'call', 'bed'][i], name, role: '', area: '', priority: ''}))
      const page = await open(t, {size, store: {...JSON.parse(raw), habits, habitlog: {'2027-05-21': {date: '2027-05-21', done: {reading: true}}}}, scripts: [startAt('2027-05-22T18:00:00Z')]}) // a Saturday at noon
      assert.equal(await left(page), '4', 'daily until told otherwise')
      await page.enter('habits')
      await openSchedule(page, 'call')
      await choose(page, 'How often', 'Certain days')
      await change(page, 'Starting', '2027-05-01')
      await saveSchedule(page)
      await page.has('[data-k="call:schedule"]', 'Monday to Friday')
      assert.equal(await left(page), '3')
      await openSchedule(page, 'stretching')
      await change(page, 'Name', 'Long stretch')
      await change(page, 'Word for counting', 'Stretches')
      await choose(page, 'How often', 'Some days a week')
      await choose(page, 'Days a week', '2')
      await change(page, 'Starting', '2027-05-05')
      await page.has('.habit-editor', 'beginning with May 2 – May 8')
      await saveSchedule(page)
      assert.equal(await left(page), '2')
      await openSchedule(page, 'bed')
      await choose(page, 'When you log it', 'Only the next morning')
      await change(page, 'Starting', '2027-05-10')
      await page.click('.habit-editor [data-k="edit:sleep"]')
      await change(page, 'Deadline 1 starts', '2027-05-10')
      await change(page, 'Deadline 1', '24:00')
      await page.click('.habit-editor .btn', 'Add a deadline')
      await change(page, 'Deadline 2 starts', '2027-05-22')
      await change(page, 'Deadline 2', '22:15')
      await page.click('.habit-editor .btn', 'Add a goal')
      await page.click('.habit-editor .btn', 'Save')
      await page.has('.habit-editor .err', 'Give every goal a first and a last night.')
      for (const [label, value] of [['starts', '2027-05-10'], ['ends', '2027-06-08']]) await change(page, `Goal 1 ${label}`, value)
      await change(page, 'Goal 1, nights on time', '99')
      await page.click('.habit-editor .btn', 'Save')
      await page.has('.habit-editor .err', 'Aim for 1 to 30.')
      await change(page, 'Goal 1, nights on time', '20')
      await saveSchedule(page)
      await page.settle()
      const now = await page.saved()
      assert.deepEqual(now.habits.map(({id, name, noun, schedule, sleep}) => ({id, name, noun, schedule, sleep})), [
        {id: 'reading', name: 'Reading', noun: undefined, schedule: undefined, sleep: undefined},
        {id: 'stretching', name: 'Long stretch', noun: 'Stretches', schedule: {'2027-05-05': {every: 'week', times: 2}}, sleep: undefined},
        {id: 'call', name: 'One call', noun: undefined, schedule: {'2027-05-01': {every: 'days', days: [1, 2, 3, 4, 5]}}, sleep: undefined},
        {id: 'bed', name: 'In bed on time', noun: undefined, schedule: {'2027-05-10': {every: 'day', log: 'next'}},
          sleep: {deadlines: {'2027-05-10': '24:00', '2027-05-22': '22:15'}, goals: {'2027-05-10': {to: '2027-06-08', nights: 20, hours: 8}}}},
      ], 'renaming keeps the id, and an untouched habit gains nothing')
      assert.equal(await page.eval(() => { const r = document.querySelector('.room[data-room="habits"]'); return r.scrollWidth - r.clientWidth }), 0)
      await page.click('.home-btn')

      // Tonight is not asked about. Last night is, and either answer settles it.
      assert.equal(await left(page), '2')
      await page.has('#week-goals .goal', '0 of 2 stretches')
      await page.click('#week-goals .goal')
      await page.has('#week-goals .goal', '1 of 2 stretches')
      assert.equal(await left(page), '2', 'a weekly goal is never outstanding')
      await page.click('.seed', 'Reading, today')
      await page.until('one left', () => document.querySelector('#s-habits b').textContent === '1')
      await page.click('.seed.night')
      await page.has('#night .card', 'Friday, May 21')
      await page.has('#night .card', 'In bed on time, by midnight')
      await page.click('#night .choice', 'Missed')
      await page.until('none left', () => document.querySelector('#s-habits b').textContent === '0')
      await page.eval(() => { const el = document.querySelector('#night .hours input'); el.focus(); el.value = '6:30'; el.dispatchEvent(new Event('change')) })
      await page.has('#night .night-count', '6.5 hours of sleep on average, from 1 night')
      await page.has('#night .night-count', '12 of 30 nights are over: 0 on time, 1 missed, 11 not logged.')
      const small = await page.eval(() => [...document.querySelectorAll('#night button, #night input')].filter(e => e.offsetHeight < 44 || e.offsetWidth < 44).map(e => e.textContent))
      assert.deepEqual(small, [])
      await page.click('#night [aria-label="The night before"]')
      await page.has('#night h2', 'Thursday night')
      await page.click('#night .choice', 'Missed')
      await page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'})
      await page.until('closed', () => document.querySelector('#night').hidden && !document.querySelector('#app').inert)
      await page.has('#tonight-flag', '2 nights missed in a row. Lights out by 10:15 PM tonight.')
      await page.settle()
      const {habitlog} = await page.saved()
      assert.deepEqual(habitlog, {
        '2027-05-20': {date: '2027-05-20', done: {bed: false}}, '2027-05-21': {date: '2027-05-21', done: {reading: true, bed: false}, hours: 6.5},
        '2027-05-22': {date: '2027-05-22', done: {reading: true, stretching: true}},
      })
      assert.equal(await page.eval(() => document.documentElement.scrollWidth), size[0])

      // The grid shows the same answers, and tonight's cell waits for the morning.
      await page.enter('habits')
      const cell = iso => page.eval(k => { const el = document.querySelector(`[data-k="bed:${k}"]`); return [el.className, el.disabled] }, iso)
      assert.deepEqual([await cell('2027-05-21'), await cell('2027-05-22')], [['cell missed', false], ['cell today future', true]])
      await page.reload()
      assert.equal(await left(page), '0')
    })
  }

  it('leaving a box by tapping something else counts both, and a date can be typed', async t => {
    const habits = [{id: 'read', name: 'Reading', schedule: {'2027-05-01': {every: 'day', log: 'confirm'}}}, {id: 'bed', name: 'Bedtime', schedule: {'2027-05-01': {every: 'day', log: 'next'}}, sleep: {deadlines: {}, goals: {}}}]
    const page = await open(t, {store: {...JSON.parse(raw), habits, habitlog: {}}, scripts: [startAt('2027-05-23T15:00:00Z')]})
    const press = async selector => { // a real press, a moment long, so anything that redraws in between would lose it
      const [x, y] = await page.eval(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }, selector)
      await page.cdp('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1})
      await new Promise(resolve => setTimeout(resolve, 80))
      await page.cdp('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button: 'left', clickCount: 1})
    }
    const type = async text => { for (const key of text) await page.cdp('Input.dispatchKeyEvent', {type: 'char', text: key}) }
    const settled = () => page.until('nothing is moving', () => !document.getAnimations().some(a => !a.animationName && a.playState === 'running' && a.effect.target?.closest?.('#night, .planner')))
    await page.click('.seed.night')
    await settled()
    await press('#night .hours input')
    await type('7.5')
    await press('[data-k="night:bed:true"]')
    await page.until('the tap counted', () => document.querySelector('[data-k="night:bed:true"]').getAttribute('aria-pressed') === 'true')
    await press('[data-k="night:done"]')
    await page.until('closed', () => document.querySelector('#night').hidden)

    await page.enter('habits')
    await page.click('[data-k="last-week"]')
    await page.has('.planner h1', 'How last week went')
    await page.eval(() => Promise.all(document.querySelector('.look-back').getAnimations().map(a => a.finished)))
    await page.eval(() => document.querySelector('[data-k="recap:2027-05-21"]').scrollIntoView({block: 'center'}))
    await press('[data-k="recap:2027-05-21"]')
    await type('8')
    await press('[data-k="bed:2027-05-21"]')
    await page.has('.recap [data-habit="bed"] .hn b', '2 of 7')
    await page.has('.recap', '7.8 average')
    await page.click('.look-back .btn', 'Done')
    await page.settle()
    const {habitlog} = await page.saved()
    assert.deepEqual([habitlog['2027-05-22'], habitlog['2027-05-21']], [{date: '2027-05-22', done: {bed: true}, hours: 7.5}, {date: '2027-05-21', done: {bed: true}, hours: 8}])

    await openSchedule(page, 'read')
    await page.has('.habit-editor .rules', 'From May 1, 2027: every day, asked again next morning')
    await choose(page, 'How often', 'Some days a week')
    await page.eval(() => document.querySelector('.habit-editor [aria-label="Starting"]').focus())
    await type('06092027')
    assert.equal(await page.eval(() => document.querySelector('.habit-editor [aria-label="Starting"]').value), '2027-06-09')
    await page.has('.habit-editor', 'beginning with Jun 6 – Jun 12')
  })

  it('the board still fits a phone with weekly goals and a morning check on it', async t => {
    const habits = [{id: 'read', name: 'Reading'}, {id: 'bed', name: 'Bedtime', schedule: {'2027-05-01': {every: 'day', log: 'next'}}, sleep: {deadlines: {}, goals: {}}}, {id: 'run', name: 'Running', schedule: {'2027-05-01': {every: 'week', times: 3}}}]
    const page = await open(t, {size: PHONE, store: {...JSON.parse(raw), habits, habitlog: {}}, scripts: [startAt('2027-05-22T18:00:00Z')]})
    assert.equal(await page.eval(() => document.documentElement.scrollHeight <= innerHeight), true)
    const small = await page.eval(() => [...document.querySelectorAll('#habits-now button')].filter(e => e.offsetWidth < 44 || e.offsetHeight < 44).map(e => e.textContent))
    assert.deepEqual(small, [])
  })

  it('a task card links, unlinks and removes, and removing can be undone', async t => {
    const page = await open(t)
    await page.fill('#t-title', 'Tagged')
    await page.submit('#add')
    await page.openTask('tagged')
    await page.click('[data-k="sheet:open:Priority"]')
    for (const name of ['Priority 1', 'Priority 3', 'None', 'Priority 1']) {
      await page.click('.choice', name)
      await page.has('[data-k="sheet:open:Priority"]', name === 'None' ? 'No priority' : name)
    }
    await page.click('[data-k="sheet:open:Life area"]')
    await page.click('.choice', 'Physical')
    await page.click('.choice', 'Tomorrow')
    await page.has('#q1', 'Tagged')
    await page.settle()
    const tagged = async () => (await page.saved()).tasks.find(x => x.id === 'tagged')
    const task = await tagged()
    assert.deepEqual([task.project, task.area, task.due], ['Priority 1', 'physical', inDays(1)])
    await page.click('.btn', 'Remove this task')
    await page.settle()
    assert.equal(await tagged(), undefined)
    await page.click('#undo .btn', 'Undo')
    await page.settle()
    assert.deepEqual(await tagged(), task, 'it comes back exactly as it was')
  })

  it('a task becomes urgent as its date gets close', async t => {
    const page = await open(t)
    for (const [title, flip] of [['Report', false], ['Newsletter', true]]) {
      await page.fill('#t-title', title)
      await page.fill('#t-due', inDays(4))
      await page.submit('#add')
      await page.has('#q2', title)
      if (flip) {
        await page.openTask(title.toLowerCase())
        await page.click('.choice', 'Not really')
        await page.closeTask()
      }
    }
    await page.has('#q4', 'Newsletter')
    await page.settle()
    await page.onLoad('{const real = Date, jump = 2 * 864e5; Date = class extends real { constructor(...a) { a.length ? super(...a) : super(real.now() + jump) } static now() { return real.now() + jump } }}')
    await page.reload()
    await page.has('#q1', 'Report')
    await page.has('#q3', 'Newsletter')
  })

  it('every stone opens its room, the arrows walk through them, and Escape goes home', async t => {
    const page = await open(t, {size: PHONE})
    const shown = () => [...document.querySelectorAll('.room')].filter(el => !el.hidden && !el.classList.contains('under')).map(el => el.dataset.room)
    for (const key of ROOMS) {
      await page.enter(key)
      assert.deepEqual(await page.eval(shown), [key])
      assert.equal(await page.eval(() => document.querySelector('#home').inert), true)
      assert.equal(await page.eval(() => document.activeElement.tagName), 'H2')
    }
    await page.click('.room-nav [aria-label="On to Ideas"]')
    await page.until('round to the first', () => !document.querySelector('.room[data-room="ideas"]').hidden && document.querySelector('.room[data-room="bucket"]').hidden)
    await page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'})
    await page.until('home', () => [...document.querySelectorAll('.room')].every(el => el.hidden) && !document.querySelector('#home').inert)
    assert.equal(await page.eval(() => document.activeElement.dataset.room), 'ideas', 'back on the stone it came from')
  })

  for (const size of [DESKTOP, PHONE]) {
    it(`a task can be carried to another group and put back at ${size[0]} px`, async t => {
      const page = await open(t, {size})
      const touch = size === PHONE
      if (touch) await page.cdp('Emulation.setTouchEmulationEnabled', {enabled: true})
      const still = async sel => { // where it is once the groups have stopped moving
        const spot = () => page.eval(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) }, sel)
        for (let last = '', now = await spot(); ; now = await spot()) {
          if (String(now) === last && await page.eval(() => !document.getAnimations().some(a => !a.animationName && a.playState === 'running'))) return now
          last = String(now)
          await new Promise(resolve => setTimeout(resolve, 90))
        }
      }
      // Real presses: a mouse drags at once, a finger holds first.
      const carry = async (id, q) => {
        const at = async sel => {
          const [x, y, w, h] = await still(sel)
          return [x + w * 0.4, y + Math.min(h / 2, 27)]
        }
        const press = (type, [x, y]) => touch
          ? page.cdp('Input.dispatchTouchEvent', {type: {down: 'touchStart', move: 'touchMove', up: 'touchEnd'}[type], touchPoints: type === 'up' ? [] : [{x, y}]})
          : page.cdp('Input.dispatchMouseEvent', {type: {down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased'}[type], x, y, button: 'left', buttons: type === 'up' ? 0 : 1, clickCount: 1})
        const from = await at(`[data-id="${id}"] .tt`)
        await press('down', from)
        if (!touch) await press('move', [from[0] + 12, from[1]])
        await page.until('picked up', () => !!document.querySelector('.carried'))
        assert.equal(await page.eval(() => document.querySelector('#matrix').dataset.open), '0', 'all four are level to drop on')
        const to = await at(`.q[data-q="${q}"]`)
        await press('move', to)
        await page.until('over the group', n => document.querySelector(`.q[data-q="${n}"]`).classList.contains('over'), q)
        await press('up', to)
        await page.until('put down', () => !document.querySelector('.carried'))
      }
      const id = await page.eval(() => document.querySelector('#q1 .task:not(.done)').dataset.id)
      await carry(id, 3)
      await page.until('in Delegate', i => !!document.querySelector(`#q3 [data-id="${i}"]`), id)
      await page.settle()
      const task = async () => (await page.saved()).tasks.find(x => x.id === id)
      assert.deepEqual([(await task()).important, (await task()).reason], [false, 'Marked not important by you'])
      assert.equal(await page.eval(() => document.querySelector('#sheet').hidden), true, 'letting go is not a tap')
      const was = JSON.parse(raw).tasks.find(x => x.id === id).due
      assert.equal((await task()).due, was, 'an urgent date stays as it was')
      assert.equal(await page.eval(() => document.querySelector('#undo span').textContent), 'Moved to Delegate')
      await page.click('#undo .btn', 'Undo')
      await page.until('back in Do now', i => !!document.querySelector(`#q1 [data-id="${i}"]`), id)

      if (touch) await page.until('Delegate is open', () => document.querySelector('.q[data-q="3"]').dataset.shape === 'open')
      if (touch) await page.click('.q[data-q="1"]')
      if (touch) await page.until('unfolded', i => document.querySelector(`[data-id="${i}"]`).offsetHeight >= 50, id)
      await page.settle()
      const before = await task()
      await carry(id, 2)
      await page.has('#sheet .card .note', 'It’s urgent because of its date')
      assert.deepEqual(await task(), before, 'a real deadline is never moved without asking')
      await page.click('.choice', 'No date')
      await page.until('in Schedule', i => !!document.querySelector(`#q2 [data-id="${i}"]`), id)
    })
  }

  it('the die picks from Do now, and finishing from its card can be undone', async t => {
    const page = await open(t)
    const urgent = await page.eval(() => [...document.querySelectorAll('#q1 .task:not(.done)')].map(el => el.dataset.id))
    await page.click('#pick')
    await page.has('#sheet .card .where', 'How about this one?')
    const title = await page.text('#sheet .card h2')
    assert.ok((await page.saved()).tasks.some(x => x.title === title && urgent.includes(x.id)))
    await page.click('#sheet .card .btn', 'Pick another')
    await page.until('a different one', first => { const h2 = document.querySelector('#sheet .card h2'); return h2 && h2.textContent !== first }, title)
    const next = await page.text('#sheet .card h2')
    await page.click('#sheet .card .btn', 'Done')
    await page.has('#undo', `Done: ${next}`)
    await page.settle()
    assert.equal((await page.saved()).tasks.find(x => x.title === next).done, true)
    await page.click('#undo .btn', 'Undo')
    await page.settle()
    const store = await page.saved()
    assert.equal(store.tasks.find(x => x.title === next).done, false)
    assert.ok(!store.completedTasks.some(x => x.title === next))
  })

  it('one box adds a task, an idea or a someday, and shows where a task will land', async t => {
    const page = await open(t)
    const aim = () => document.querySelector('.q.aim')?.dataset.q
    await page.eval(() => document.querySelector('#t-title').focus())
    assert.equal(await page.eval(aim), '2')
    await page.click('#add .choice', 'Tomorrow')
    assert.equal(await page.eval(aim), '1')
    await page.fill('#t-title', 'Tomorrow thing')
    await page.submit('#add')
    await page.has('#q1', 'Tomorrow thing')
    await page.click('#add .choice', 'Idea')
    assert.equal(await page.eval(aim), undefined)
    await page.fill('#t-title', 'A loose thought')
    await page.submit('#add')
    await page.click('#add .choice', 'Someday')
    await page.fill('#t-title', 'See the northern lights twice')
    await page.submit('#add')
    await page.has('.idea', 'A loose thought')
    await page.has('.bucket-item', 'See the northern lights twice')
    await page.settle()
    const {ideas, bucketList, tasks} = await page.saved()
    assert.ok(ideas.some(x => x.text === 'A loose thought') && bucketList.some(x => x.text === 'See the northern lights twice'))
    assert.ok(!tasks.some(x => /thought|lights/.test(x.title)))
  })

  it('today’s plants are one tap, and nothing moves when motion is turned off', async t => {
    const page = await open(t)
    await page.click('.seed', 'Reading, today')
    await page.has('#s-habits', '1')
    await page.settle()
    assert.equal((await page.saved()).habitlog[denverISODate()].done.reading, true)

    const calm = await open(t, {scripts: ["{const real = matchMedia; window.matchMedia = q => q.includes('reduced-motion') ? {matches: true, media: q, addEventListener() {}} : real(q)}"]})
    await calm.cdp('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]})
    const places = () => [...document.querySelectorAll('.stone')].map(el => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)] })
    const first = await calm.eval(places)
    assert.ok(first.every(([x, y]) => x >= 0 && y > 0), JSON.stringify(first))
    await calm.click('.seed', 'Reading, today')
    await calm.settle()
    assert.deepEqual(await calm.eval(places), first)
    assert.deepEqual(await calm.eval(() => document.getAnimations().map(a => a.animationName ?? 'script')), [])
    await calm.enter('goals')
    await calm.click('.home-btn')
    assert.equal(await calm.eval(() => document.querySelector('.room[data-room="goals"]').hidden), true)
  })

  for (const size of [DESKTOP, PHONE]) {
    it(`the demo runs once, shows every step, and changes nothing at ${size[0]} px`, async t => {
      const page = await open(t, {size, firstRun: true})
      const before = JSON.stringify(await page.saved())
      const press = key => page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key, code: key})
      const slide = n => page.until(`slide ${n}`, i => document.querySelectorAll('.pips button')[i]?.getAttribute('aria-current') === 'true', n)
      await page.has('.slides', 'Everything rests small. Touch it and it opens.')
      assert.equal(await page.eval(() => document.querySelector('#app').inert), true)
      const words = await page.eval(() => [...document.querySelectorAll('.slide>p')].map(p => p.textContent.split(/\s+/).length))
      assert.ok(words.length === 4 && words.every(n => n <= 25), String(words))
      await press('ArrowRight')
      await slide(1)
      await press('ArrowLeft')
      await slide(0)
      await page.eval(() => { const track = document.querySelector('.track'); track.scrollTo({left: track.clientWidth * 2, behavior: 'instant'}) })
      await slide(2) // a swipe
      await page.click('.pips button', 'Slide 4')
      await slide(3)
      await page.has('.slides .skip', 'Skip, let me in')
      await page.click('.slides .next', 'Show me around')

      for (let i = 1; i <= 8; i++) {
        await page.has('.tip .count', `${i} of 8`)
        await page.until(`step ${i} is lit and its card is on screen`, () => {
          const tip = document.querySelector('.tip').getBoundingClientRect()
          const ring = document.querySelector('.ring').getBoundingClientRect()
          return tip.top >= 0 && tip.left >= 0 && tip.right <= innerWidth && tip.bottom <= innerHeight
            && ring.height > 30 && ring.top < innerHeight - 60 && ring.bottom > 60
        })
        assert.ok(await page.eval(() => document.querySelector('.tip').contains(document.activeElement)), 'focus stays in the card')
        assert.ok(await page.eval(() => [...document.querySelectorAll('.tip button')].every(b => b.offsetHeight >= 44)))
        if (i === 3) {
          await press('ArrowLeft')
          await page.has('.tip .count', '2 of 8')
          await press('ArrowRight')
          await page.has('.tip .count', '3 of 8')
        }
        await page.click('.tip .next')
      }
      await page.has('.tour.done', "You're in. Capture one thing.")
      await page.click('.tour.done .next', 'Write it down')
      assert.equal(await page.eval(() => document.activeElement.id), 't-title')
      assert.equal(await page.eval(() => document.querySelector('#app').inert), false)
      assert.equal(JSON.stringify(await page.saved()), before, 'the demo never saves')

      await page.reload()
      assert.equal(await page.eval(() => !!document.querySelector('.slides, .tour')), false, 'it does not come back')
      await page.click('#settings-btn')
      await page.click('#demo-btn')
      await page.has('.slides', 'Everything rests small. Touch it and it opens.')
      await press('Escape')
      await page.until('closed', () => !document.querySelector('.slides'))
      assert.equal(await page.eval(() => document.activeElement.id), 'settings-btn')
    })
  }

  // Walk the session. `answers` are the lines typed on each writing screen, in order.
  async function plan(page, span, answers) {
    const answer = async (title, list) => {
      await page.has('.sheet h1', title)
      await page.eval(values => {
        const fields = document.querySelectorAll('.sheet input[type=text], .sheet textarea')
        values.forEach((value, i) => {
          fields[i].value = value
          fields[i].dispatchEvent(new Event('input'))
        })
      }, list)
      await page.click('.sheet .btn', 'Continue')
    }
    await page.click('#plan-btn')
    await page.click('.opening .btn', 'Begin')
    await page.eval(i => document.querySelectorAll('.span')[i].click(), ['week', 'month', 'quarter', 'year'].indexOf(span))
    await page.click('.opening .btn', 'Continue')
    await answer('Who am I?', answers.identity)
    await answer('Moments you are grateful for', ['The lake'])
    await answer('Who will you pray for?', ['Mom'])
    await answer('Three wins by', answers.wins)
    await page.click('.sheet .btn', 'Start')
    await page.has('.words', 'Sit up tall')
    return answer
  }

  it('a month session guides, saves the plan and fills the matrix', async t => {
    const page = await open(t)
    const answer = await plan(page, 'month', {identity: ['a finisher'], wins: ['I launched it', 'I ran daily']})
    const line = () => [...document.querySelectorAll('.words > div:not(.gone) p')].at(-1).textContent
    await page.until('it moves on by itself', () => ![...document.querySelectorAll('.words > div:not(.gone) p')].at(-1).textContent.startsWith('Sit up'))
    const key = name => page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: name, code: name})
    const heard = []
    for (let i = 0; i < 60 && await page.eval(() => !!document.querySelector('.playing')); i++) {
      heard.push(await page.eval(line))
      await key('ArrowRight')
    }
    for (const text of ['I am a finisher', 'The lake', 'Mom', 'I launched it', 'I ran daily', 'Now, plan it.']) assert.ok(heard.includes(text), text)

    await answer('What lights me up?', ['The ski trip'])
    await answer('Biggest opportunities', ['Finish the checklist', 'Skip me'])
    await answer('Every role you carry', ['Plan the route', 'Draft quarterly budget'])
    await answer('Look back', ['Mixed week.'])
    await page.has('.sheet h1', 'Here is your plan.')
    await page.eval(() => {
      document.querySelector('[aria-label="Add Skip me"]').click()
      const day = document.querySelector('[aria-label="Date for Plan the route"]')
      day.value = day.min
      day.dispatchEvent(new Event('change'))
    })
    page.state.failing = true
    await page.click('.sheet .btn', 'Make it real')
    await page.has('.sheet .err', 'Your plan is still here')
    page.state.failing = false
    await page.click('.sheet .btn', 'Make it real')
    await page.has('.opening', 'Now create it.')
    await page.click('.opening .btn', 'Go to my board')
    await page.has('#plan-card', 'I launched it')

    const {plans, tasks} = await page.saved()
    assert.equal(plans.length, 1)
    assert.deepEqual([plans[0].horizon, plans[0].wins, plans[0].lights, plans[0].review], ['month', ['I launched it', 'I ran daily'], ['The ski trip'], 'Mixed week.'])
    const added = tasks.filter(x => x.reason.startsWith('Planned for'))
    assert.deepEqual(added.map(x => [x.title, x.role]), [['Finish the checklist', ''], ['Plan the route', 'role-a']], 'unchecked and repeated items stay off')
    assert.equal(added[1].due, plans[0].start)

    await page.click('#plan-card .btn', 'Read the plan')
    await page.has('.planner', 'Finish the checklist')
    await page.click('.planner .btn', 'Close')
    await page.click('#plan-btn')
    await page.click('.opening .btn', 'Begin')
    await page.eval(() => document.querySelectorAll('.span')[1].click())
    await page.click('.opening .btn', 'Continue')
    assert.equal(await page.eval(() => document.querySelector('.sheet input').value), 'a finisher', 'it remembers who you are')
  })

  for (const [span, size, check] of [
    ['quarter', DESKTOP, s => s.quarterlyGoals.find(q => q.name === 'Role A')?.goals.map(g => [g.text, g.role])],
    ['year', PHONE, s => s.goals.physical.y1.slice(1).map(g => [g.text, g.role ?? 'role-a'])],
  ]) {
    it(`a ${span} plan becomes ${span === 'year' ? 'yearly' : 'quarterly'} goals at ${size[0]} px`, async t => {
      const page = await open(t, {size})
      const answer = await plan(page, span, {identity: [], wins: []})
      await page.click('.player .pill', 'Skip to planning')
      await answer('What lights me up?', [])
      await answer('Biggest opportunities', [])
      await answer(span === 'year' ? 'Every part of your life' : 'Every role you carry', ['Big thing'])
      await answer('Look back', [])
      await page.click('.sheet .btn', 'Make it real')
      await page.has('.opening', 'Now create it.')
      const store = await page.saved()
      assert.deepEqual(check(store), [['Big thing', 'role-a']])
      assert.equal(store.tasks.length, JSON.parse(raw).tasks.length)
    })
  }

  it('leaving a session keeps your answers in the tab and saves nothing', async t => {
    const page = await open(t)
    await plan(page, 'month', {identity: ['patient'], wins: ['Done']})
    await page.cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'})
    await page.has('.ask', 'Leave for now?')
    await page.click('.ask .pill', 'Leave')
    await page.until('closed', () => !document.querySelector('.planner') && !document.querySelector('#app').inert)
    assert.equal((await page.saved()).plans, undefined)
    await page.reload()
    await page.click('#plan-btn')
    await page.click('.opening .btn', 'Pick up where I left off')
    await page.has('.sheet h1', 'Find a quiet place.')
    for (let i = 0; i < 4; i++) await page.click('.sheet .pill', 'Back')
    await page.has('.sheet h1', 'Who am I?')
    assert.equal(await page.eval(() => document.querySelector('.sheet input').value), 'patient')
  })

  it('no slide is cut off in a short window', async t => {
    for (const size of [[1280, 600], [667, 375], [360, 640]]) {
      const page = await open(t, {size, firstRun: true})
      await page.has('.slides', 'Everything rests small. Touch it and it opens.')
      const cut = await page.eval(() => [...document.querySelectorAll('.slide')].map(s => s.scrollHeight - s.clientHeight))
      assert.deepEqual(cut, [0, 0, 0, 0], size.join(' x '))
    }
  })

  it('the demo explains an empty board without filling it', async t => {
    const page = await open(t, {store: {...JSON.parse(raw), tasks: [], completedTasks: [], habits: [], habitlog: {}}})
    await page.click('#settings-btn')
    await page.click('#demo-btn')
    for (let i = 0; i < 4; i++) await page.click('.slides .next')
    for (let i = 0; i < 3; i++) await page.click('.tip .next')
    await page.has('.tip', 'Your tasks will appear in these four groups')
    await page.click('.tip .skip')
    assert.equal(await page.eval(() => document.querySelectorAll('.task').length), 0)
  })
})
