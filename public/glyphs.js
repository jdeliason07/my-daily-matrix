// A small drawing for each part of the app, in flat shapes. Classes a, b, c take their colors from where
// they stand; the ones named in app.css sway, turn or hop.
const INK = 'class="a"'
export const GLYPHS = {
  ideas: `<g class="rise"><circle class="b" cx="22" cy="27" r="14"/><circle class="c" cx="17.500" cy="22" r="4"/></g><circle class="b pop1" cx="38" cy="15" r="5.500"/><circle class="b pop2" cx="33" cy="5.500" r="3"/>`,
  habits: `<path ${INK} d="M22 45V27h4v18z"/><g class="sway"><path class="b" d="M24 30C9 31 4 21 5 11c12-1 20 6 19 19z"/><path class="c" d="M24 24c0-12 7-18 19-18 1 11-6 19-19 18z"/></g>`,
  priorities: `<g class="stack"><path ${INK} d="M5 41c0-5 7-8 19-8s19 3 19 8c0 3-3 4-6 4H11c-3 0-6-1-6-4z"/><path class="b s2" d="M10 27c0-5 6-7 14-7s14 2 14 7c0 4-5 6-14 6s-14-2-14-6z"/><path class="c s3" d="M15 13c0-5 4-8 9-8s9 3 9 8c0 4-4 6-9 6s-9-2-9-6z"/></g>`,
  roles: `<g class="tilt"><path class="b" d="M11 32C11 17 14 8 24 8s13 9 13 24z"/><path ${INK} d="M11.500 25h25l.5 7H11z"/><path class="b" d="M2 34c0-2 2-3 4-3h36c2 0 4 1 4 3 0 5-10 8-22 8S2 39 2 34z"/></g>`,
  quarterly: `<g class="turn"><path class="b" d="M22 22V4A20 20 0 0 0 4 22z"/><path ${INK} d="M26 22h18A20 20 0 0 0 26 4z"/><path class="c" d="M26 26v18a20 20 0 0 0 18-18z"/><path ${INK} d="M22 26H4a20 20 0 0 0 18 18z"/></g>`,
  goals: `<path ${INK} d="M2 44 18 19l8 12 5-7 15 20z"/><path class="c" d="m18 19 5 7.500-5 3-5-3z"/><path ${INK} d="M17 3h2.600v18H17z"/><path class="b wave" d="M19.600 4C25 1 28 8 35 5v10c-7 3-10-4-15.400-1z"/>`,
  mission: `<circle ${INK} cx="24" cy="24" r="21"/><g class="needle"><path class="b" d="m24 6 6 18H18z"/><path class="c" d="m24 42-6-18h12z"/></g><circle ${INK} cx="24" cy="24" r="2.600"/>`,
  accomplished: `<path ${INK} d="M14 3h20v5H14z"/><path class="c" d="M12 10h24c4 3 6 7 6 13v15c0 5-3 7-7 7H13c-4 0-7-2-7-7V23c0-6 2-10 6-13z"/><circle class="b m1" cx="16" cy="36" r="6"/><circle ${INK} cx="30" cy="37" r="5.500"/><circle class="b m2" cx="25" cy="26" r="5"/>`,
  vision: `<g class="tilt"><rect ${INK} x="3" y="7" width="42" height="35" rx="6"/><rect class="c" x="8" y="12" width="32" height="25" rx="2.500"/><circle class="b sunny" cx="31" cy="19.500" r="4.500"/><path ${INK} d="M8 34.500 18 21l7.500 9 4-4.500L40 37H10.500C9 37 8 36 8 34.500z"/></g>`,
  bucket: `<g class="float"><path class="b" d="M24 2c11 0 17 8 17 16 0 9-8 13-12 18H19C15 31 7 27 7 18 7 10 13 2 24 2z"/><path class="c" d="M24 2c5 0 7 8 7 16 0 8-3 13-4 18h-6c-1-5-4-10-4-18 0-8 2-16 7-16z"/><path ${INK} d="M18.500 38h11l-1.500 8h-8z"/></g>`,
  sun: `<g class="rays"><path d="M24-1 27 7h-6zM24 49l-3-8h6zM-1 24l8-3v6zM49 24l-8 3v-6zM6.300 6.300l7.800 3.500-4.300 4.300zM41.700 41.700l-7.800-3.500 4.300-4.300zM6.300 41.700l3.500-7.800 4.300 4.300zM41.700 6.300l-3.500 7.800-4.300-4.300z"/></g><circle cx="24" cy="24" r="13"/>`,
  dice: `<rect ${INK} x="5" y="5" width="38" height="38" rx="11"/><g class="b"><circle cx="16" cy="16" r="4"/><circle cx="32" cy="16" r="4"/><circle cx="24" cy="24" r="4"/><circle cx="16" cy="32" r="4"/><circle cx="32" cy="32" r="4"/></g>`,
}
export function glyph(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 48 48')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', `glyph g-${name}`)
  svg.innerHTML = GLYPHS[name] // fixed drawings above, never user text
  return svg
}
