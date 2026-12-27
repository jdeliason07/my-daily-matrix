import test from 'node:test'
import assert from 'node:assert/strict'
import {opening, rolePractice, closing} from '../lib/planning-cues.mjs'

const roles = ['Brother', 'Student', 'Friend', 'Mentor', 'Teammate']
const entries = roles.map((role,i) => ({role, action: 'Specific task ' + i, when: 'Tuesday'}))
const byId = (cues, id) => cues.find(c => c.id === id)
const total = cues => cues.reduce((sum, c) => sum + c.seconds, 0)

test('Energy first, manual journal gate second, past week first in meditation', () => {
  const start = opening(['A', 'B', 'C'])
  assert.deepEqual(start.slice(0,3).map(c=>c.id), ['energy','journal','review'])
  assert.equal(start[0].seconds,30)
  assert.equal(start[0].bed,'energy')
  assert.equal(start[1].bed,null)
  assert.equal(start[1].waitFor,'ready')
  assert.deepEqual(start.slice(2,7).map(c=>c.id), ['review','best','improve','release','arrive'])
  assert.deepEqual(start[2].before.slice(2,5),['A','B','C'])
  assert.match(opening()[2].before.join(' '), /Bring to mind/)
  assert.equal(opening(['A','B','C','D','E','F'])[2].before.includes('F'),false)
})

test('Four uninterrupted visits alternate with four full writing windows', () => {
  const middle = opening().slice(7,15)
  for (const [i, id] of ['gratitude','chance','success','love'].entries()) {
    const [visit,write] = middle.slice(i*2,i*2+2)
    assert.deepEqual([visit.id,visit.eyes,visit.seconds],[id,'closed',90])
    assert.deepEqual([write.id,write.eyes,write.seconds,write.bell],[id+'-write','open',60,true])
    assert.deepEqual([...visit.during,...write.during],[])
  }
  assert.equal(total(middle),600)
})

test('Role prompts end before the quiet half of the first minute, then two plus two on paper', () => {
  const rolesPart = opening().slice(-4)
  assert.deepEqual(rolesPart.map(c=>c.seconds),[60,120,120,0])
  assert.deepEqual(rolesPart[0].during.map(c=>c.at), [0,10,20])
  assert.equal(rolesPart.at(-1).waitFor,'roles')
})

for (const n of [3,4,5]) test(n + ' roles yield one guided cycle, one action each, save, briefing and full rest', () => {
  const part = rolePractice(roles.slice(0,n))
  assert.equal(part.length,n*2+1)
  for (let i=0;i<n;i++) {
    const [meditate,write] = part.slice(2*i,2*i+2)
    assert.equal(meditate.before.at(-1),roles[i]+'.')
    assert.deepEqual([meditate.seconds,write.seconds],[120,60])
    assert.deepEqual(meditate.during.map(c=>c.at),[0,40,80])
    assert.equal(write.eyes,'open')
  }
  assert.equal(part.at(-1).waitFor,'saved')
  const end = closing({commitments:entries.slice(0,n)})
  assert.deepEqual(end.map(c=>c.id), ['briefing','rest','end'])
  assert.equal(end[1].seconds,300)
  assert.equal(end[1].during.length,0)
  assert.equal(end[2].bell,true)
  const all = [...opening(), ...part, ...end]
  assert.equal(total(all),1335 + 180*n)
  assert.equal(new Set(all.map(c=>c.id)).size,all.length)
  assert.deepEqual(all.map(c=>c.waitFor).filter(Boolean),['ready','roles','saved','return'])
  for (const c of all) {
    assert.ok(c.during.every(d=>d.at>=0 && d.at<c.seconds))
    assert.ok(c.before.every(s=>s && typeof s === 'string'))
  }
})

test('Missing, duplicate and out-of-range roles or empty action cannot start the next part', () => {
  for (const invalid of [roles.slice(0,2),[...roles,'Coach'],['A','a ','B'],['A','B',' ']]) {
    assert.throws(()=>rolePractice(invalid),RangeError)
  }
  assert.throws(()=>closing({commitments:[...entries.slice(0,2),{role:'Friend',action:' '}]}),RangeError)
})

test('Briefing contains only supplied choices, up to two other tasks and two goals, omitting empty sections', () => {
  const spoken = data=>byId(closing({commitments:entries,...data}),'briefing').before.join(' ')
  assert.doesNotMatch(spoken({}),/heads-up|goal to keep|goals to keep|undefined/)
  const b = spoken({tasks:['Alpha','Beta','Gamma'],goals:['Delta','Epsilon','Zeta']})
  for(const e of entries) assert.ok(b.includes(e.action))
  assert.match(b,/Alpha.*Beta.*Delta.*Epsilon/)
  assert.doesNotMatch(b,/Gamma|Zeta/)
})

test('Planning ahead respects a review week that has not finished', () => {
  for (const previous of [[], ['Finish a draft','Attend practice','Call family']]) {
    const spoken=opening(previous,{reviewOpen:true}).slice(2,6).flatMap(c=>c.before).join(' ')
    assert.doesNotMatch(spoken,/last week|week is over/i)
    assert.match(spoken,/week you’re finishing/)
    assert.match(spoken,/best moment/)
    assert.match(spoken,/Take the lesson/)
  }
})
