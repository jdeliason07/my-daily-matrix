// Every color has to stay readable wherever the board writes in it, by day and by night.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'

const read = name => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8')
const css = await read('app.css')
const script = await read('theme.js')

const rgb = hex => (hex.length === 4 ? [...hex.slice(1)].map(c => c + c) : hex.slice(1).match(/../g)).map(part => parseInt(part, 16))
const light = color => {
  const [r, g, b] = color.map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share))
const values = block => Object.fromEntries([...block.matchAll(/--([\w-]+):(#[0-9A-Fa-f]{3,6})/g)].map(([, name, hex]) => [name, rgb(hex)]))

const names = script.match(/color', all: \[(.*?)\]/)[1].match(/\w+/g)
const night = values(css.match(/:root\{\n {2}color-scheme:dark[^}]*\}/)[0])
const day = values(css.match(/:root\[data-theme="light"\]\{\n {2}color-scheme:light[^}]*\}/)[0])

test('there are six colors, and each one has its styles', () => {
  assert.equal(names.length, 6)
  for (const name of names) assert.match(css, new RegExp(`\\[data-color=${name}\\]\\{--hot:`))
})

for (const name of names) {
  test(`${name} is readable by day and by night`, () => {
    const color = values(css.match(new RegExp(`\\[data-color=${name}\\]\\{([^}]*)\\}`))[0])
    const check = (what, a, b, least) => assert.ok(contrast(a, b) >= least, `${what}: ${contrast(a, b).toFixed(2)}, needs ${least}`)
    check('text on the color', color['on-hot'], color.hot, 4.5)
    check('small text on the color', mix(color['on-hot'], color.hot, 0.84), color.hot, 4.5)
    check('Plan on its button', color['on-dome'], color.hot, 3)
    for (const paper of ['bg', 'panel', 'raise']) {
      check(`the color as text at night on ${paper}`, color['hot-lit'], night[paper], 4.5)
      check(`the color as text by day on ${paper}`, color['hot-deep'], day[paper], 4.5)
    }
  })
}
