// Sound for planning sessions: the two supplied tracks, a soft bell, and a voice that lives on this device.
const TRACKS = {energy: '/audio/energy.mp3', focus: '/audio/focus-loop.mp3'}
const LEVEL = {energy: 0.8, focus: 0.55} // at full volume; both drop further under speech
const DUCKED = {energy: 0.3, focus: 0.42}

/* ---------- voice ---------- */

const speech = window.speechSynthesis
export const canSpeak = !!speech

// Only voices that run on this device. Online ones would send your plan to another company.
export const localVoices = () => (speech ? speech.getVoices().filter(v => v.localService && /^en([-_]|$)/i.test(v.lang)) : [])
export const onlineVoicesOnly = () => !localVoices().length && !!speech?.getVoices().some(v => /^en([-_]|$)/i.test(v.lang))

// Lists arrive late in some browsers, so wait a moment before deciding there is nothing.
export const voicesReady = () => new Promise(resolve => {
  if (!speech || localVoices().length) return resolve()
  speech.addEventListener?.('voiceschanged', resolve, {once: true})
  setTimeout(resolve, 1500)
})

// Deep, unhurried voices by the names Apple, Microsoft and Google give them.
const DEEP = /\b(evan|nathan|tom|aaron|alex|daniel|arthur|oliver|gordon|lee|rishi|reed|rocko|eddy|david|mark|guy|christopher|eric|roger|steffan|adam|male)\b/i
const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|kathy)\b/i
function rank(v) {
  return (DEEP.test(v.name) ? 40 : 0) + (/premium/i.test(v.name) ? 30 : /enhanced|natural|neural|siri/i.test(v.name) ? 20 : 0)
    + (/^en[-_]us/i.test(v.lang) ? 5 : 0) - (NOVELTY.test(v.name) ? 90 : 0) + (v.default ? 1 : 0)
}
export const rankedVoices = () => localVoices().sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
export const pickVoice = uri => localVoices().find(v => v.voiceURI === uri) ?? rankedVoices()[0] ?? null

let current = null // held so the browser cannot discard it before it finishes
export const voice = {
  // Resolves true once the words are out, false if the device could not say them.
  speak(text, options = {}, again = true) {
    const {uri = '', volume = 1, rate = 0.84, pitch = 0.9} = options
    const chosen = pickVoice(uri)
    if (!chosen) return Promise.resolve(false)
    return new Promise(resolve => {
      const words = new SpeechSynthesisUtterance(text)
      let started = false
      let limit
      const done = ok => {
        clearTimeout(limit)
        if (current?.words === words) current = null
        resolve(ok)
      }
      Object.assign(words, {voice: chosen, lang: chosen.lang, volume, rate, pitch})
      words.onstart = () => {
        started = true
        clearTimeout(limit) // some browsers never report the end
        limit = setTimeout(() => {
          speech.cancel()
          done(true)
        }, 5000 + text.split(/\s+/).length * 900)
      }
      words.onend = () => done(true)
      words.onerror = () => {
        if (started || current?.words !== words) return done(true)
        if (!again) return done(false)
        clearTimeout(limit) // some browsers drop speech that follows a cancel too closely; try once more
        setTimeout(() => (current?.words === words ? voice.speak(text, options, false).then(resolve) : resolve(true)), 150)
      }
      limit = setTimeout(() => {
        speech.cancel()
        done(false)
      }, 5000)
      current = {words, done}
      if (speech.speaking || speech.pending) speech.cancel() // only ever one voice
      speech.resume() // a session left on pause would hold everything after it
      speech.speak(words)
    })
  },
  cancel() {
    const old = current
    current = null
    if (speech?.speaking || speech?.pending) speech.cancel()
    old?.done(true)
  },
  // iPhones only allow later speech if something was spoken inside a tap.
  unlock() {
    if (!speech) return
    const nothing = new SpeechSynthesisUtterance(' ')
    nothing.volume = 0
    speech.speak(nothing)
  },
}

/* ---------- music and bell ---------- */

// Some browsers keep the silence an MP3 adds at each end. If this one did, trim it, line the waves up
// so the end matches the beginning, and blend the seam. A clean loop is returned untouched.
export function seamless(channels, rate) {
  const loud = i => channels.some(data => Math.abs(data[i]) > 0.0008)
  const length = channels[0].length
  let from = 0
  let to = length
  while (from < length && !loud(from)) from++
  while (to > from && !loud(to - 1)) to--
  if (from >= to || (from < rate * 0.002 && length - to < rate * 0.002)) return channels
  const blend = Math.min(Math.round(rate * 0.05), Math.floor((to - from) / 4))
  const [data] = channels
  const likeness = end => {
    let both = 0
    let power = 1e-9
    for (let i = 0; i < blend; i += 8) {
      both += data[from + i] * data[end - blend + i]
      power += data[end - blend + i] ** 2
    }
    return both / Math.sqrt(power)
  }
  let end = to
  let best = -Infinity
  for (let e = to; e > to - blend; e -= 2) {
    const now = likeness(e)
    if (now > best) [best, end] = [now, e]
  }
  return channels.map(source => {
    const out = source.slice(from, end - blend)
    for (let i = 0; i < blend; i++) out[i] = source[from + i] * (i / blend) + source[end - blend + i] * (1 - i / blend)
    return out
  })
}

export function createSound({onLost = () => {}} = {}) {
  const Context = window.AudioContext || window.webkitAudioContext
  let ctx
  let room // the music's volume, as chosen
  let bed = null // {name, source, fade, duck}
  let level = 1
  let ducked = false
  let held = false // paused on purpose
  let loading
  let turn = 0 // a newer request replaces one still fading or waiting
  const tracks = {}
  const glide = (param, value, seconds) => {
    param.cancelScheduledValues(ctx.currentTime)
    param.setTargetAtTime(value, ctx.currentTime, seconds / 3)
  }

  function open() {
    if (ctx) return
    if (navigator.audioSession) navigator.audioSession.type = 'playback' // play even when an iPhone is on silent
    ctx = new Context()
    room = ctx.createGain()
    room.gain.value = level
    room.connect(ctx.destination)
    ctx.addEventListener('statechange', () => {
      if (ctx && bed && !held && ctx.state !== 'running') onLost() // a phone call, or the system took the speaker
    })
  }

  async function fetchTrack(name) {
    const res = await fetch(TRACKS[name])
    if (!res.ok) throw new Error(`${name} did not load`)
    const buffer = await ctx.decodeAudioData(await res.arrayBuffer())
    if (name !== 'focus') return buffer
    const channels = seamless(Array.from({length: buffer.numberOfChannels}, (_, i) => buffer.getChannelData(i)), buffer.sampleRate)
    if (channels[0].length === buffer.length) return buffer
    const loop = ctx.createBuffer(channels.length, channels[0].length, buffer.sampleRate)
    channels.forEach((data, i) => loop.copyToChannel(data, i))
    return loop
  }

  function drop(old, seconds) {
    glide(old.fade.gain, 0, seconds)
    old.source.stop(ctx.currentTime + seconds + 0.3)
  }

  // The browser starts audio only after a tap, so confirm it is really running.
  async function running() {
    held = false
    if (ctx.state === 'running') return true
    ctx.resume().catch(() => {})
    for (let i = 0; i < 40 && ctx?.state !== 'running'; i++) await new Promise(resolve => setTimeout(resolve, 50))
    return ctx?.state === 'running'
  }

  return {
    // Fetch and decode both tracks. True when they are ready to play.
    load() {
      if (!Context) return Promise.resolve(false)
      loading ??= (async () => {
        try {
          open()
          await Promise.all(Object.keys(TRACKS).map(async name => { tracks[name] ??= await fetchTrack(name) }))
          return true
        } catch {
          loading = null
          return false
        }
      })()
      return loading
    },
    unlock() {
      if (!Context) return
      open()
      held = false
      ctx.resume().catch(() => {})
    },
    // Resolves once the bed is what was asked for: started, faded out, or already playing.
    async bed(name, {offset = 0, fade = 0.6, music = true} = {}) {
      const mine = ++turn
      const want = music ? name : null
      if ((bed?.name ?? null) === want) return !want || running()
      if (bed) {
        const old = bed
        bed = null
        drop(old, fade)
        await new Promise(resolve => setTimeout(resolve, fade * 1000))
        if (mine !== turn) return true
      }
      if (!want) return true
      if (!tracks[want] || !(await running())) return false
      if (mine !== turn) return true
      const source = ctx.createBufferSource()
      const gain = ctx.createGain()
      const duck = ctx.createGain()
      source.buffer = tracks[want]
      source.loop = want === 'focus'
      gain.gain.value = want === 'energy' ? LEVEL.energy : 0
      duck.gain.value = ducked ? DUCKED[want] : 1
      source.connect(gain).connect(duck).connect(room)
      source.start(0, want === 'energy' ? Math.min(offset, source.buffer.duration) : 0)
      if (want === 'focus') glide(gain.gain, LEVEL.focus, 5)
      bed = {name: want, source, fade: gain, duck}
      return true
    },
    // Forget the energy track so a replay starts it from the top.
    rewind() {
      if (bed?.name !== 'energy') return
      drop(bed, 0.1)
      bed = null
    },
    duck(on) {
      ducked = on
      if (bed) glide(bed.duck.gain, on ? DUCKED[bed.name] : 1, on ? 0.35 : 1.4)
    },
    volume(value) {
      level = value
      if (ctx) glide(room.gain, value, 0.3)
    },
    bell() {
      if (!ctx || ctx.state !== 'running') return
      const at = ctx.currentTime + 0.02
      ;[[392, 0.13, 4.6], [784, 0.05, 3.2], [1176, 0.018, 2]].forEach(([freq, loud, ring]) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.frequency.value = freq
        gain.gain.setValueAtTime(0.0001, at)
        gain.gain.exponentialRampToValueAtTime(loud, at + 0.03)
        gain.gain.exponentialRampToValueAtTime(0.0001, at + ring)
        osc.connect(gain).connect(ctx.destination)
        osc.start(at)
        osc.stop(at + ring + 0.1)
      })
    },
    pause() {
      held = true
      ctx?.suspend()
    },
    resume() {
      held = false
      ctx?.resume().catch(() => {})
    },
    close() {
      const old = ctx
      if (old && bed) drop(bed, 0.6)
      bed = null
      ctx = null
      loading = null
      for (const name of Object.keys(tracks)) delete tracks[name]
      if (old) setTimeout(() => old.close(), 1200)
    },
  }
}
