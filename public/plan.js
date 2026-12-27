// The planning session: opening words, a guided priming with a rising sun, then the plan itself.
// Nothing is saved until the last screen. Answers wait in this tab until then.
import {HORIZONS, LENGTHS, WORDS, planPeriod, primingScript, scriptMinutes} from '/plan-logic.js'

const DRAFT = 'daily-matrix-plan-draft'
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const clean = list => (list ?? []).map(s => s.trim()).filter(Boolean)
const day = iso => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const longDay = iso => day(iso).toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'})

/* ---------- the scene: hills before dawn ---------- */

const SCENE = `precision highp float;uniform vec2 R;uniform float T,D,B,G;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float f(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=p*2.03+vec2(13.7,7.9);a*=.5;}return v;}
void main(){vec2 u=gl_FragCoord.xy/R.y;float w=R.x/R.y,x=(u.x-.5*w),y=u.y;
float up=clamp((y-.26)/.74,0.,1.);
vec3 top=mix(vec3(.013,.035,.026),vec3(.075,.205,.140),D),mid=mix(vec3(.030,.080,.055),vec3(.185,.360,.245),D),low=mix(vec3(.055,.135,.090),vec3(.900,.905,.660),D);
vec3 c=mix(low,mid,smoothstep(0.,.30,up));c=mix(c,top,smoothstep(.22,1.,up));
vec2 sun=vec2(0.,.17+.15*D);float d=length((vec2(x,y)-sun)*vec2(.82,1.));float lift=1.+.22*B+G*.9;
c+=vec3(1.,.93,.62)*exp(-d*mix(9.,4.6,D))*mix(.05,.62,D)*lift;c+=vec3(1.,.98,.86)*smoothstep(.062,.050,d)*smoothstep(.45,.8,D);
float ray=f(vec2(atan(x,y-sun.y+.02)*5.,T*.05));c+=vec3(.85,.90,.60)*pow(max(0.,ray-.42),1.5)*exp(-d*2.4)*D*(.5+G*1.1);
float cl=f(vec2(x*1.5+T*.012,y*5.5));c+=mix(vec3(.03,.06,.045),vec3(.42,.42,.27),D)*smoothstep(.48,.86,cl)*smoothstep(1.,.12,up)*(.35+.6*D);
vec2 g=vec2(u.x*46.,y*46.),id=floor(g);float s=h(id);vec2 q=fract(g)-.5-(vec2(h(id+3.),h(id+9.))-.5)*.6;
c+=vec3(.85,.95,.88)*step(.955,s)*smoothstep(.11,.0,length(q))*(.45+.55*sin(T*.9+s*80.))*smoothstep(.34,.62,y)*clamp(1.-D*2.1,0.,1.);
for(int i=0;i<4;i++){float k=float(i);float ridge=.335-k*.070+(.115-k*.018)*(f(vec2(x*(1.15+k*.75)+k*17.3+T*.0016*(k+1.),k*4.1))-.42)*1.7;
float e=1.5/R.y,m=smoothstep(ridge+e,ridge-e,y);
vec3 far=mix(vec3(.028,.075,.052),vec3(.420,.560,.390),D*(1.-k*.17)),near=vec3(.012,.036,.025);
vec3 hill=mix(far,near,k/3.);hill+=mix(vec3(0.),vec3(.62,.62,.36),D)*exp(-abs(x)*2.2)*(1.-k/3.2)*.24*lift;
hill+=mix(vec3(.012,.03,.02),vec3(.34,.42,.28),D)*smoothstep(ridge-.075,ridge-.13,y)*(1.-k/3.4)*.55;c=mix(c,hill,m);}
c+=(h(gl_FragCoord.xy+fract(T)*61.)-.5)*.022;gl_FragColor=vec4(c,1.);}`

function createScene(canvas) {
  const gl = canvas.getContext('webgl', {antialias: false, alpha: false})
  const state = {light: 0, breath: 0, glow: 0}
  const aim = {light: 0, breath: 0, glow: 0}
  let raf = 0
  let last = 0
  let time = 12
  let at = {}
  if (gl) {
    const shader = (kind, source) => {
      const s = gl.createShader(kind)
      gl.shaderSource(s, source)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s))
      return s
    }
    const program = gl.createProgram()
    gl.attachShader(program, shader(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'))
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, SCENE))
    gl.bindAttribLocation(program, 0, 'a')
    gl.linkProgram(program)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    at = Object.fromEntries(['R', 'T', 'D', 'B', 'G'].map(k => [k, gl.getUniformLocation(program, k)]))
  }
  function draw() {
    if (!gl) return
    gl.uniform2f(at.R, canvas.width, canvas.height)
    gl.uniform1f(at.T, time)
    gl.uniform1f(at.D, state.light)
    gl.uniform1f(at.B, state.breath)
    gl.uniform1f(at.G, state.glow)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function size() {
    const k = Math.min(devicePixelRatio || 1, 1.5) * 0.8
    canvas.width = innerWidth * k
    canvas.height = innerHeight * k
    gl?.viewport(0, 0, canvas.width, canvas.height)
    draw()
  }
  function frame(now) {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, (now - last) / 1000 || 0)
    last = now
    if (!calm.matches) time += dt
    const go = (key, speed) => { state[key] += (aim[key] - state[key]) * (calm.matches ? 1 : 1 - Math.exp(-dt * speed)) }
    go('light', 0.35)
    go('breath', 1.4)
    go('glow', aim.glow > state.glow ? 1.6 : 0.9)
    draw()
  }
  size()
  addEventListener('resize', size)
  raf = requestAnimationFrame(frame)
  return {
    set: values => Object.assign(aim, values),
    stop() {
      cancelAnimationFrame(raf)
      removeEventListener('resize', size)
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}

/* ---------- music: a slow pad made on the spot, so there is no file to load ---------- */

const CHORDS = [
  [73.42, 146.83, 220, 277.18, 329.63], [98, 146.83, 246.94, 293.66, 369.99],
  [61.74, 123.47, 220, 293.66, 369.99], [55, 164.81, 220, 277.18, 246.94],
]

function createMusic() {
  const Context = window.AudioContext || window.webkitAudioContext
  if (!Context) return null
  let ctx
  let out
  let room
  let timer
  let turn = 0
  let on = true
  function tone(freq, start, rise, stay, fall, level, type = 'sine') {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.value = freq
    osc.detune.value = Math.random() * 8 - 4
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(level, start + rise)
    gain.gain.setValueAtTime(level, start + rise + stay)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + rise + stay + fall)
    osc.connect(gain).connect(room)
    osc.start(start)
    osc.stop(start + rise + stay + fall + 0.1)
  }
  function chord() {
    const notes = CHORDS[turn++ % CHORDS.length]
    notes.forEach((f, i) => {
      tone(f, ctx.currentTime + i * 0.35, 5, 5, 8, i ? 0.05 : 0.11)
      tone(f * 2.001, ctx.currentTime + i * 0.35, 7, 2, 8, 0.012, 'triangle')
    })
  }
  return {
    start() {
      if (ctx) return ctx.resume()
      ctx = new Context()
      out = ctx.createGain()
      out.gain.value = 0
      const length = ctx.sampleRate * 5
      const echo = ctx.createBuffer(2, length, ctx.sampleRate)
      for (const channel of [0, 1]) {
        const data = echo.getChannelData(channel)
        for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3
      }
      const reverb = ctx.createConvolver()
      reverb.buffer = echo
      const soft = ctx.createBiquadFilter()
      soft.type = 'lowpass'
      soft.frequency.value = 1500
      const wet = ctx.createGain()
      wet.gain.value = 0.55
      room = ctx.createGain()
      room.connect(soft).connect(out)
      soft.connect(reverb).connect(wet).connect(out)
      out.connect(ctx.destination)
      out.gain.linearRampToValueAtTime(on ? 0.75 : 0, ctx.currentTime + 4)
      chord()
      timer = setInterval(chord, 11_000)
    },
    bell(up = 0) {
      if (ctx) [587.33, 880, 1174.66].forEach((f, i) => tone(f * (up ? 1.5 : 1), ctx.currentTime + i * 0.09, 0.02, 0.05, 4.5, 0.035 / (i + 1)))
    },
    celebrate() {
      if (ctx) [293.66, 369.99, 440, 587.33, 739.99, 880].forEach((f, i) => tone(f, ctx.currentTime + i * 0.16, 0.9, 1.6, 5, 0.05))
    },
    pause: () => ctx?.suspend(),
    resume: () => ctx?.resume(),
    set(value) {
      on = value
      if (!ctx) return
      out.gain.cancelScheduledValues(ctx.currentTime)
      out.gain.setTargetAtTime(on ? 0.75 : 0, ctx.currentTime, 0.5)
    },
    stop() {
      clearInterval(timer)
      if (!ctx) return
      out.gain.cancelScheduledValues(ctx.currentTime)
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.8)
      const old = ctx
      ctx = null
      setTimeout(() => old.close(), 3500)
    },
  }
}

/* ---------- voice: the device's own ---------- */

const speech = window.speechSynthesis
function bestVoice() {
  const voices = speech.getVoices().filter(v => /^en[-_]/i.test(v.lang))
  for (const wish of [/premium/i, /enhanced|natural/i, /google us english/i, /samantha|ava|allison|aaron|evan/i]) {
    const found = voices.find(v => wish.test(v.name))
    if (found) return found
  }
  return voices.find(v => /en[-_]us/i.test(v.lang)) ?? voices[0]
}
// Resolves when the words are finished, or after a limit, because some browsers never report the end.
function say(text) {
  return new Promise(resolve => {
    const words = new SpeechSynthesisUtterance(text)
    words.voice = bestVoice() ?? null
    words.rate = 0.84
    words.pitch = 0.95
    words.onend = words.onerror = resolve
    setTimeout(resolve, 2500 + text.length * 130)
    speech.speak(words)
  })
}

/* ---------- the session ---------- */

export function createPlanner({h, today, getStore, areas, goalsOf, reviewFacts, savePlan}) {
  const app = document.getElementById('app')
  let root = null
  let scene
  let music
  let player = null
  let draft
  let step = 0
  let opener
  let wake

  const button = (cls, text, onclick, props = {}) => h('button', {type: 'button', class: cls, onclick, ...props}, text)
  const period = () => draft.period
  const span = () => period().horizon
  const when = () => `${period().next ? 'next' : 'this'} ${span()}`

  function load() {
    try { return JSON.parse(sessionStorage.getItem(DRAFT)) } catch { return null }
  }
  function keep() {
    try { sessionStorage.setItem(DRAFT, JSON.stringify(draft)) } catch {}
  }
  function forget() {
    try { sessionStorage.removeItem(DRAFT) } catch {}
  }

  function fresh() {
    const previous = [...getStore().plans].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
    return {
      period: null, length: 'full', voice: !!speech, music: true, identity: previous?.identity ?? [], people: previous?.people ?? [],
      grateful: [], wins: [], lights: [], opportunities: [], actions: {}, skip: [], review: '',
    }
  }

  function open(from = null) {
    if (root) return
    opener = from
    draft = load() ?? fresh()
    root = h('div', {class: 'planner', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Planning session'},
      h('canvas', {class: 'scene', 'aria-hidden': 'true'}),
      h('div', {class: 'stage'}),
      button('round leave', '✕', leave, {'aria-label': 'Leave planning'}))
    document.body.append(root)
    app.inert = true
    scene = createScene(root.querySelector('.scene'))
    music = createMusic()
    document.addEventListener('keydown', onKey)
    welcome()
  }

  function close() {
    stopPlayer()
    music?.stop()
    scene.stop()
    document.removeEventListener('keydown', onKey)
    root.remove()
    root = null
    app.inert = false
    opener?.focus({preventScroll: true})
  }

  function leave() {
    if (!root.querySelector('.ask')) {
      player?.pause(true)
      const ask = h('div', {class: 'ask', role: 'alertdialog', 'aria-label': 'Leave planning?'}, h('div', {class: 'panel'},
        h('h2', {}, 'Leave for now?'), h('p', {}, 'What you wrote stays in this tab, so you can pick it back up.'),
        h('div', {class: 'row'}, button('pill', 'Leave', close), button('btn', 'Keep going', () => {
          ask.remove()
          player?.pause(false)
        }))))
      if (!draft.period) return close()
      root.append(ask)
      ask.querySelector('.btn').focus()
    }
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      return root.querySelector('.ask') ? root.querySelector('.ask .btn').click() : leave()
    }
    if (event.key === 'Tab') {
      const box = root.querySelector('.ask') ?? root
      const stops = [...box.querySelectorAll('button:not(:disabled), input, textarea, select')].filter(el => el.checkVisibility())
      const edge = event.shiftKey ? stops[0] : stops.at(-1)
      if (document.activeElement === edge || !box.contains(document.activeElement)) {
        event.preventDefault()
        ;(event.shiftKey ? stops.at(-1) : stops[0])?.focus()
      }
    }
    if (player && !root.querySelector('.ask')) player.key(event)
  }

  // Swap what is on the stage. Each screen breathes in; the sun moves with it.
  function stage(light, ...nodes) {
    scene.set({light, breath: 0, glow: 0})
    root.classList.toggle('writing', light > 0.5) // shade the sunrise behind words you need to read
    const box = root.querySelector('.stage')
    box.className = 'stage'
    box.replaceChildren(...nodes.flat(Infinity).filter(Boolean))
    box.scrollTop = 0
    return box
  }

  /* ---- opening words ---- */
  function welcome() {
    const back = !!draft.period
    stage(0,
      h('div', {class: 'opening'},
        h('p', {class: 'vast l1'}, 'Everything is created twice.'),
        h('p', {class: 'vast l2'}, 'This is the first time.'),
        h('div', {class: 'row l3'},
          back && button('pill', 'Start over', () => {
            forget()
            draft = fresh()
            choose()
          }),
          button('btn white', back ? 'Pick up where I left off' : 'Begin', () => {
            if (draft.music) music?.start()
            if (back) go(draft.step ?? 0)
            else choose()
          }))))
    root.querySelector('.btn').focus({preventScroll: true})
  }

  function choose() {
    const plans = getStore().plans
    const last = [...plans].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
    stage(0.06, h('div', {class: 'sheet wide'},
      h('h1', {}, 'What are you creating?'),
      h('div', {class: 'spans'}, HORIZONS.map(key => {
        const p = planPeriod(key, today())
        return button('span', [h('b', {}, p.name), h('span', {}, p.label)], () => {
          draft.period = p
          keep()
          words()
        })
      })),
      last && button('btn-link', `Read my last plan (${last.label})`, () => read(last, choose))))
    root.querySelector('.span').focus({preventScroll: true})
  }

  function words() {
    const {text, from} = WORDS[span()]
    stage(0.1, h('div', {class: 'opening'},
      h('p', {class: 'vast l1'}, text), h('p', {class: 'from l2'}, from),
      h('div', {class: 'row l3'}, button('btn white', 'Continue', () => go(0)))))
    root.querySelector('.btn').focus({preventScroll: true})
  }

  /* ---- writing screens ---- */
  // A list where Enter opens the next line. `values` is edited in place.
  function lines(values, {max = 6, min = 3, placeholder = '', label, lead = ''}) {
    const box = h('div', {class: 'lines'})
    const add = (value = '', focus = false) => {
      const input = h('input', {type: 'text', placeholder: box.children.length ? '' : placeholder, 'aria-label': `${label} ${box.children.length + 1}`, autocomplete: 'off'})
      input.value = value
      input.addEventListener('input', store)
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        const next = input.parentElement.nextElementSibling?.querySelector('input')
        if (next) next.focus()
        else if (box.children.length < max && input.value.trim()) add('', true)
      })
      box.append(h('label', {class: 'line'}, lead && h('span', {}, lead), input))
      if (focus) input.focus()
    }
    const store = () => {
      values.splice(0, values.length, ...[...box.querySelectorAll('input')].map(i => i.value))
      keep()
    }
    for (let i = 0; i < Math.max(min, Math.min(max, clean(values).length)); i++) add(clean(values)[i])
    box.offer = text => {
      const free = [...box.querySelectorAll('input')].find(i => !i.value.trim())
      if (free) free.value = text
      else if (box.children.length < max) add(text)
      store()
    }
    return box
  }

  function offers(list, target, values) {
    const left = list.filter(text => !clean(values).includes(text)).slice(0, 6)
    if (!left.length) return null
    return h('div', {class: 'offers'}, h('p', {class: 'hint'}, 'From your board'),
      h('div', {class: 'tags'}, left.map(text => button('chip', text, event => {
        target.offer(text)
        event.currentTarget.remove()
      }))))
  }

  function ownGoals() {
    const store = getStore()
    if (span() === 'year') return areas.flatMap(a => goalsOf(store, a.key).y1.map(g => g.text))
    const quarter = store.quarterlyGoals.flatMap(s => s.goals.map(g => g.text))
    if (span() === 'quarter') return quarter
    return [...quarter, ...store.tasks.filter(t => !t.done && t.important !== false).map(t => t.title)]
  }

  // A year is planned by life area; shorter spans by role, or by area until there are roles.
  function lenses() {
    const {roles} = getStore()
    return span() === 'year' || !roles.length
      ? areas.map(a => ({kind: 'area', id: a.key, name: a.name}))
      : roles.map(r => ({kind: 'role', id: r.id, name: r.name}))
  }

  const STEPS = [
    () => {
      const list = lines(draft.identity, {max: 8, min: 4, label: 'I am', lead: 'I am', placeholder: 'someone who shows up'})
      return {light: 0.12, title: 'Who am I?', body: 'Choose the words carefully. You are reminding yourself who you really are.', nodes: [list]}
    },
    () => ({
      light: 0.14, title: 'Moments you are grateful for', body: 'Three moments you would live again. You will go back to them in a minute.',
      nodes: [lines(draft.grateful, {max: 3, label: 'Moment', placeholder: 'The morning at the lake'})],
    }),
    () => ({
      light: 0.15, title: 'Who will you pray for?', body: 'The people and things you care about most.',
      nodes: [lines(draft.people, {max: 6, label: 'Person'})],
    }),
    () => {
      const list = lines(draft.wins, {max: 3, label: 'Win', placeholder: 'I crossed the finish line'})
      return {
        light: 0.16, title: `Three wins by ${day(period().end).toLocaleDateString('en-US', {month: 'long', day: 'numeric', ...(span() === 'year' && {year: 'numeric'})})}`,
        body: 'Write each one as if it already happened.', nodes: [list, offers(ownGoals(), list, draft.wins)],
      }
    },
    ready,
    () => ({
      light: 0.9, title: 'What lights me up?', body: 'What are you excited about? Give yourself something to look forward to, big or small.',
      nodes: [lines(draft.lights, {max: 8, label: 'Something exciting', placeholder: 'A trip, a game, a person, a project'})],
    }),
    () => {
      const list = lines(draft.opportunities, {max: 5, label: 'Opportunity'})
      return {
        light: 0.92, title: 'Biggest opportunities', body: `What are the most impactful things you can do ${when()} to reach your goals? They tell you what to say yes to, and what to say no to.`,
        nodes: [list],
      }
    },
    () => ({
      light: 0.94, wide: true, title: span() === 'year' ? 'Every part of your life' : 'Every role you carry',
      body: `What are the most important things you can do ${when()} in each one? Two or three is plenty.`,
      nodes: [h('div', {class: 'lenses'}, lenses().map(({kind, id, name}) => {
        const values = draft.actions[`${kind}:${id}`] ??= []
        return h('section', {}, h('h3', {}, name), lines(values, {max: 3, min: 2, label: name}))
      }))],
    }),
    () => {
      const box = h('textarea', {rows: '6', 'aria-label': 'What did you actually do?', placeholder: 'Be honest and be kind.'})
      box.value = draft.review
      box.addEventListener('input', () => {
        draft.review = box.value
        keep()
      })
      const facts = reviewFacts(span())
      return {
        light: 0.95, title: 'Look back', body: `What did you actually do this past ${span()}?`,
        nodes: [facts.length > 0 && h('ul', {class: 'facts'}, facts.map(f => h('li', {}, f))), box],
      }
    },
    review,
  ]

  function go(i) {
    stopPlayer()
    step = Math.max(0, Math.min(STEPS.length - 1, i))
    draft.step = step
    keep()
    const made = STEPS[step]()
    if (!made) return
    const {light, title, body, nodes, wide} = made
    stage(light, h('form', {class: `sheet${wide ? ' wide' : ''}`, onsubmit: event => {
      event.preventDefault()
      go(step + 1)
    }},
      h('p', {class: 'eyebrow'}, period().label), h('h1', {}, title), h('p', {class: 'ask-text'}, body), nodes,
      h('div', {class: 'row end'}, button('pill', 'Back', () => (step ? go(step - 1) : choose())), h('button', {type: 'submit', class: 'btn white'}, 'Continue'))))
    root.querySelector('.sheet input, .sheet textarea')?.focus({preventScroll: true})
  }

  /* ---- priming ---- */
  function script() {
    return primingScript({
      identity: clean(draft.identity), grateful: clean(draft.grateful), people: clean(draft.people), wins: clean(draft.wins),
      end: longDay(period().end), length: draft.length,
    })
  }

  function ready() {
    const time = h('span')
    const show = () => {
      time.textContent = `About ${scriptMinutes(script())} minutes`
      keep()
    }
    const pick = (name, options, get, set) => h('div', {class: 'pick', role: 'group', 'aria-label': name}, options.map(([value, text]) => {
      const el = button('vision-kind', text, () => {
        set(value)
        for (const other of el.parentElement.children) other.setAttribute('aria-pressed', String(other === el))
        show()
      }, {'aria-pressed': String(get() === value)})
      return el
    }))
    const toggle = (name, key) => {
      const el = button('vision-kind', name, () => {
        draft[key] = !draft[key]
        el.setAttribute('aria-pressed', String(draft[key]))
        if (key === 'music') {
          if (draft.music) music?.start()
          music?.set(draft.music)
        }
        keep()
      }, {'aria-pressed': String(draft[key])})
      return el
    }
    show()
    stage(0.03, h('div', {class: 'sheet center'},
      h('h1', {}, 'Find a quiet place.'),
      h('p', {class: 'ask-text'}, 'You will remember who you are, go back to what you are grateful for, pray for your people, and see your three wins already done.'),
      pick('Length', Object.entries(LENGTHS).map(([k, v]) => [k, v.name]), () => draft.length, value => { draft.length = value }),
      h('div', {class: 'pick'}, speech && toggle('Voice', 'voice'), toggle('Music', 'music')),
      h('p', {class: 'hint'}, time),
      h('div', {class: 'row mid'}, button('pill', 'Back', () => go(step - 1)), button('btn white', 'Start', play))))
    root.querySelector('.btn').focus({preventScroll: true})
    return null
  }

  function stopPlayer() {
    player?.stop()
    player = null
  }

  function play() {
    stopPlayer()
    if (draft.music) music?.start()
    navigator.wakeLock?.request('screen').then(lock => { wake = lock }, () => {})
    const all = script()
    const total = all.reduce((sum, line) => sum + line.hold, 0)
    const wordsBox = h('div', {class: 'words', 'aria-live': 'polite'})
    const orb = h('div', {class: 'orb', 'aria-hidden': 'true', hidden: true})
    const bar = h('i')
    const pauseBtn = button('round', '❚❚', () => pause(!paused), {'aria-label': 'Pause'})
    const controls = h('div', {class: 'player'},
      button('round', '‹', () => show(at - 1), {'aria-label': 'Previous line'}), pauseBtn,
      button('round', '›', () => show(at + 1), {'aria-label': 'Next line'}),
      button('pill', 'Skip to planning', () => go(step + 1)))
    const box = stage(0.03, orb, wordsBox, controls, h('div', {class: 'journey', 'aria-hidden': 'true'}, bar))
    box.classList.add('playing')

    let at = -1
    let spent = 0
    let speaking = false
    let paused = false
    let held = false
    let raf = 0
    let last = 0
    let idle
    let beat = ''

    function show(i) {
      if (i >= all.length) return go(step + 1)
      at = Math.max(0, i)
      spent = 0
      beat = ''
      held = false
      const line = all[at]
      if (line.phase !== all[at - 1]?.phase) music?.bell(line.phase === 'Victory')
      scene.set({light: line.light, breath: 0, glow: 0})
      orb.hidden = line.kind !== 'breath'
      write(line.kind === 'breath' ? 'Breathe in' : line.text, line)
      voice(line.kind === 'breath' ? '' : [line.text, line.sub].filter(Boolean).join('. '))
      box.classList.toggle('celebrating', line.kind === 'celebrate')
    }
    function write(text, line = {}) {
      for (const old of wordsBox.children) {
        old.classList.add('gone')
        setTimeout(() => old.remove(), 1300)
      }
      wordsBox.append(h('div', {class: line.mine ? 'mine' : ''}, h('p', {}, text), line.sub && h('small', {}, line.sub),
        line.kind === 'celebrate' && h('small', {class: 'hold'}, 'Press and hold')))
    }
    async function voice(text) {
      speech?.cancel()
      speaking = false
      if (!draft.voice || !speech || !text) return
      const mine = at
      speaking = true
      await say(text)
      if (mine === at) speaking = false
    }
    function breathe() {
      const t = spent % 12
      const [name, scale] = t < 4 ? ['Breathe in', 0.5 + t / 8] : t < 6 ? ['Hold', 1] : ['Let it go', 1 - (t - 6) / 12]
      orb.style.transform = `scale(${scale.toFixed(3)})`
      scene.set({breath: (scale - 0.5) * 2})
      if (beat && beat !== name) write(name)
      if (beat !== name) voice(name)
      beat = name
    }
    function tick(now) {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.1, (now - last) / 1000 || 0)
      last = now
      if (paused) return
      const line = all[at]
      spent += dt
      if (line.kind === 'breath') breathe()
      if (line.kind === 'celebrate') scene.set({glow: held ? 1 : spent > line.hold - 3 ? 0.55 : 0.12})
      const before = all.slice(0, at).reduce((sum, l) => sum + l.hold, 0)
      bar.style.width = `${Math.min(100, (before + Math.min(spent, line.hold)) / total * 100)}%`
      if (spent >= line.hold && (!speaking || line.kind === 'breath') && !held) show(at + 1)
    }
    function pause(value) {
      paused = value
      pauseBtn.textContent = paused ? '▶' : '❚❚'
      pauseBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause')
      if (paused) {
        speech?.pause()
        music?.pause()
      } else {
        speech?.resume()
        if (draft.music) music?.resume()
      }
    }
    function awake() {
      box.classList.remove('idle')
      clearTimeout(idle)
      idle = setTimeout(() => { if (!paused) box.classList.add('idle') }, 3200)
    }
    const press = event => {
      awake()
      if (all[at].kind !== 'celebrate' || event.target.closest('button')) return
      held = true
      music?.celebrate()
      navigator.vibrate?.([20, 60, 30, 60, 50])
    }
    const release = () => {
      if (!held) return
      held = false
      spent = Math.max(spent, all[at].hold - 2.5) // let the light settle, then move on
    }
    const hide = () => { if (document.hidden) pause(true) }
    box.addEventListener('pointerdown', press)
    box.addEventListener('pointermove', awake)
    addEventListener('pointerup', release)
    addEventListener('pointercancel', release)
    document.addEventListener('visibilitychange', hide)
    player = {
      pause,
      key(event) {
        awake()
        if (event.key === 'ArrowRight') show(at + 1)
        else if (event.key === 'ArrowLeft') show(at - 1)
        else if (event.key === ' ' && event.target.tagName !== 'BUTTON') pause(!paused)
        else return
        event.preventDefault()
      },
      stop() {
        cancelAnimationFrame(raf)
        clearTimeout(idle)
        speech?.cancel()
        wake?.release?.()
        wake = null
        box.className = 'stage'
        box.removeEventListener('pointerdown', press)
        box.removeEventListener('pointermove', awake)
        removeEventListener('pointerup', release)
        removeEventListener('pointercancel', release)
        document.removeEventListener('visibilitychange', hide)
      },
    }
    show(0)
    awake()
    raf = requestAnimationFrame(tick)
    pauseBtn.focus({preventScroll: true})
  }

  /* ---- the plan ---- */
  function items() {
    const list = clean(draft.opportunities).map(text => ({key: `top:${text}`, text, kind: '', id: '', name: 'Biggest opportunities'}))
    for (const {kind, id, name} of lenses()) {
      for (const text of clean(draft.actions[`${kind}:${id}`])) list.push({key: `${kind}:${id}:${text}`, text, kind, id, name})
    }
    return list
  }

  function body(plan) {
    const group = (title, list) => list.length > 0 && h('section', {}, h('h3', {}, title), h('ul', {}, list.map(text => h('li', {}, text))))
    return [
      plan.wins.length > 0 && h('div', {class: 'paper stacked won'}, h('p', {class: 'eyebrow'}, 'It is done'), plan.wins.map(win => h('p', {class: 'win-line'}, win))),
      h('div', {class: 'pairs'}, group('I am', plan.identity), group('What lights me up', plan.lights)),
    ]
  }

  function review() {
    const list = items()
    const plan = {wins: clean(draft.wins), identity: clean(draft.identity), lights: clean(draft.lights)}
    const where = {year: `your ${period().label} goals`, quarter: 'your quarterly goals', month: 'your matrix', week: 'your matrix'}[span()]
    const days = span() === 'week'
      ? Array.from({length: 7}, (_, i) => new Date(day(period().start).getFullYear(), day(period().start).getMonth(), day(period().start).getDate() + i))
      : []
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    draft.due ??= {}
    const error = h('p', {class: 'err', role: 'alert'})
    const save = button('btn white', 'Make it real', async () => {
      save.disabled = true
      error.textContent = ''
      const now = new Date()
      const chosen = list.filter(item => !draft.skip.includes(item.key)).map(item => ({...item, due: draft.due[item.key] ?? ''}))
      const {horizon, start, end, label} = period()
      const ok = await savePlan({
        id: `plan-${now.getTime().toString(36)}`, horizon, start, end, label, ...plan,
        grateful: clean(draft.grateful), people: clean(draft.people), opportunities: clean(draft.opportunities),
        actions: list.filter(i => i.kind).map(({kind, id, name, text}) => ({kind, id, name, text})), review: draft.review.trim(), createdAt: now.toISOString(),
      }, chosen)
      if (ok) return finished(chosen.length, where)
      save.disabled = false
      error.textContent = 'Could not save. Your plan is still here. Check your connection and try again.'
    })
    stage(1, h('div', {class: 'sheet wide'},
      h('p', {class: 'eyebrow'}, period().label), h('h1', {}, 'Here is your plan.'), body(plan),
      list.length > 0 && h('section', {class: 'going'}, h('h3', {}, `Going on ${where}`), h('ul', {}, list.map(item => {
        const check = h('input', {type: 'checkbox', checked: !draft.skip.includes(item.key), 'aria-label': `Add ${item.text}`, onchange: () => {
          draft.skip = check.checked ? draft.skip.filter(k => k !== item.key) : [...draft.skip, item.key]
          keep()
        }})
        const pick = days.length > 0 && h('select', {'aria-label': `Day for ${item.text}`, onchange: () => {
          draft.due[item.key] = pick.value
          keep()
        }}, h('option', {value: ''}, 'Any day'), days.map(d => h('option', {value: iso(d)}, d.toLocaleDateString('en-US', {weekday: 'long'}))))
        if (pick) pick.value = draft.due[item.key] ?? ''
        const date = span() === 'month' && h('input', {type: 'date', min: period().start, max: period().end, 'aria-label': `Date for ${item.text}`, onchange: () => {
          draft.due[item.key] = date.value
          keep()
        }})
        if (date) date.value = draft.due[item.key] ?? ''
        return h('li', {}, check, h('span', {}, item.text, h('small', {}, item.name)), pick || date)
      }))),
      span() === 'week' && list.length > 0 && h('p', {class: 'hint'}, 'Put these in your week first. Everything else fits around them.'),
      error, h('div', {class: 'row end'}, button('pill', 'Back', () => go(step - 1)), save)))
    save.focus({preventScroll: true})
    return null
  }

  function finished(count, where) {
    forget()
    draft = {...draft, period: null}
    music?.celebrate()
    stage(1, h('div', {class: 'opening high'},
      h('p', {class: 'vast l1'}, 'Now create it.'),
      h('p', {class: 'from l2'}, count ? `${count} ${count === 1 ? 'thing is' : 'things are'} on ${where}.` : 'Your plan is saved.'),
      h('div', {class: 'row l3'}, button('btn white', 'Go to my board', close))))
    root.classList.remove('writing') // full sun for this one
    root.querySelector('.btn').focus({preventScroll: true})
  }

  function read(plan, back) {
    const actions = Object.entries(Object.groupBy?.(plan.actions ?? [], a => a.name) ?? {'What I will do': plan.actions ?? []})
    const part = (title, list) => list?.length > 0 && h('section', {}, h('h3', {}, title), h('ul', {}, list.map(text => h('li', {}, text))))
    stage(0.8, h('div', {class: 'sheet wide'},
      h('p', {class: 'eyebrow'}, plan.label), h('h1', {}, 'Your plan'), body({wins: plan.wins ?? [], identity: plan.identity ?? [], lights: plan.lights ?? []}),
      h('div', {class: 'pairs'}, part('Biggest opportunities', plan.opportunities), actions.map(([name, list]) => part(name, list.map(a => a.text)))),
      plan.review && h('section', {}, h('h3', {}, 'Looking back'), h('p', {class: 'long-text'}, plan.review)),
      h('div', {class: 'row end'}, button('btn white', back === close ? 'Close' : 'Back', back))))
    root.querySelector('.btn').focus({preventScroll: true})
  }

  return {
    open,
    active: () => !!root,
    forget,
    openPlan(plan, from) {
      open(from)
      read(plan, close)
    },
  }
}
