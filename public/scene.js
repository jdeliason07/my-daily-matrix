// The landscape. createScene is the planning session's slow sunrise. createSky is the home screen's:
// flat hills and turning rays that answer the pointer, the time of day, and whatever you finish.
const calm = matchMedia('(prefers-reduced-motion: reduce)')

// One full-screen fragment shader. Returns {gl, at} with its uniforms, or nothing without WebGL.
function program(canvas, source, names) {
  const gl = canvas.getContext('webgl', {antialias: false, alpha: false})
  if (!gl) return {}
  const shader = (kind, text) => {
    const s = gl.createShader(kind)
    gl.shaderSource(s, text)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s))
    return s
  }
  const made = gl.createProgram()
  gl.attachShader(made, shader(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'))
  gl.attachShader(made, shader(gl.FRAGMENT_SHADER, source))
  gl.bindAttribLocation(made, 0, 'a')
  gl.linkProgram(made)
  gl.useProgram(made)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  return {gl, at: Object.fromEntries(names.map(k => [k, gl.getUniformLocation(made, k)]))}
}

/* ---------- the planning sunrise ---------- */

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

export function createScene(canvas) {
  const {gl, at} = program(canvas, SCENE, ['R', 'T', 'D', 'B', 'G'])
  const state = {light: 0, breath: 0, glow: 0}
  const aim = {light: 0, breath: 0, glow: 0}
  let raf = 0
  let last = 0
  let time = 12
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

/* ---------- the home sky ---------- */

// N day, P how much of today is done, K the kick after finishing something, M pointer, S the sun, H horizon height.
const SKY = `precision highp float;uniform vec2 R,M,S;uniform float T,N,P,K,H;
float h(float n){return fract(sin(n*127.1)*43758.5453);}
float hill(float x,float k){return .5*sin(x*(1.1+k*.5)+k*2.3+T*.05*(k+1.))+.28*sin(x*(2.3+k*.4)-k*1.7-T*.03)+.12*sin(x*5.1+k*4.);}
void main(){vec2 p=gl_FragCoord.xy/R.y,s=S/R.y;float w=R.x/R.y;vec2 m=(M/R.y-vec2(w*.5,.5));
vec3 top=mix(vec3(.035,.115,.078),vec3(.640,.870,.930),N),low=mix(vec3(.110,.330,.205),vec3(1.,.955,.760),N);
float y=clamp((p.y-H)/(1.-H),0.,1.);vec3 c=mix(low,top,pow(y,.62));
vec2 d=p-s;float r=length(d),a=atan(d.y,d.x)/3.14159;
float n=18.,turn=a*n+T*.10+K*.7;float ray=smoothstep(.47,.53,abs(fract(turn)-.5)*2.);
float reach=smoothstep(1.35+P*.5+K*.6,.05,r);c=mix(c,mix(vec3(.170,.440,.265),vec3(1.,.985,.880),N),ray*reach*(.30+.28*P+.5*K));
float halo=exp(-r*(4.6-1.6*P-1.4*K));c+=mix(vec3(.42,.36,.10),vec3(.10,.06,-.06),N)*halo*(.35+.75*P+.9*K);
for(int i=0;i<3;i++){float k=float(i);float top2=H*(1.06-k*.30)+.030*(1.+.5*k)*hill((p.x-w*.5+m.x*(.02+.03*k))*2.1,k)-m.y*.010*(k+1.);float e=1.4/R.y;
vec3 g=i==0?mix(vec3(.085,.285,.175),vec3(.560,.800,.420),N):i==1?mix(vec3(.055,.205,.128),vec3(.345,.655,.360),N):mix(vec3(.030,.130,.082),vec3(.170,.455,.280),N);
g+=mix(vec3(.10,.10,.02),vec3(.05,.05,.0),N)*exp(-abs(p.x-s.x)*(3.2-1.2*K))*(P*.7+K);c=mix(c,g,smoothstep(top2+e,top2-e,p.y));}
for(int i=0;i<26;i++){float k=float(i),q=h(k+.3);vec2 b=vec2(fract(h(k)+T*.0045*(.4+q)+.02*sin(T*.3+k))*w,H*.55+fract(h(k+7.)+T*.012*(.3+q))*(1.-H*.5));b+=m*(.03+.05*q);
float o=length(p-b);c+=mix(vec3(.75,.85,.35),vec3(1.,1.,.9),N)*smoothstep(.0045*(.5+q),.0,o)*(.35+.4*sin(T*(.6+q)+k*3.))*(1.-.4*N);}
gl_FragColor=vec4(c,1.);}`

export function createSky(canvas) {
  const {gl, at} = program(canvas, SKY, ['R', 'T', 'N', 'P', 'K', 'H', 'M', 'S'])
  const state = {day: 0, done: 0, kick: 0, mx: 0.5, my: 0.5}
  const aim = {day: 0, done: 0, mx: 0.5, my: 0.5}
  let sun = [0.5, 0.06] // both as fractions of the window, from the bottom left
  let ground = 0.2
  let time = Math.random() * 60
  let last = 0
  let raf = 0
  let still = false
  let k = 1
  let pace = 30 // milliseconds between pictures: thirty a second is plenty for a sky, and kinder to a battery
  let detail = 1
  let born = false
  let tick = 0
  let gap = 16
  function draw() {
    if (!gl) return
    const {width, height} = canvas
    gl.uniform2f(at.R, width, height)
    gl.uniform1f(at.T, time)
    gl.uniform1f(at.N, state.day)
    gl.uniform1f(at.P, state.done)
    gl.uniform1f(at.K, state.kick)
    gl.uniform1f(at.H, ground)
    gl.uniform2f(at.M, state.mx * width, state.my * height)
    gl.uniform2f(at.S, sun[0] * width, sun[1] * height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function size() {
    k = Math.min(devicePixelRatio || 1, 2) * (innerWidth * innerHeight > 1.2e6 ? 0.6 : 0.75) * detail
    canvas.width = Math.max(1, Math.round(innerWidth * k))
    canvas.height = Math.max(1, Math.round(innerHeight * k))
    gl?.viewport(0, 0, canvas.width, canvas.height)
    draw()
  }
  function frame(now) {
    raf = requestAnimationFrame(frame)
    gap += (Math.min(400, now - tick) - gap) * 0.06
    tick = now
    if (gap > 44 && detail > 0.3) { // too much for this device: a simpler sky, so everything else stays quick
      detail *= 0.6
      pace *= 1.7
      gap = 16
      size()
    }
    if (now - last < pace) return
    const dt = Math.min(0.08, (now - last) / 1000 || 0)
    last = now
    time += dt
    const go = (key, speed) => { state[key] += (aim[key] - state[key]) * (1 - Math.exp(-dt * speed)) }
    go('day', 2.2)
    go('done', 1.1)
    go('mx', 3)
    go('my', 3)
    state.kick *= Math.exp(-dt * 1.7)
    draw()
  }
  const point = event => {
    aim.mx = event.clientX / innerWidth
    aim.my = 1 - event.clientY / innerHeight
  }
  function run() {
    cancelAnimationFrame(raf)
    if (calm.matches || still || document.hidden) {
      Object.assign(state, {day: aim.day, done: aim.done})
      draw()
    } else raf = requestAnimationFrame(frame)
  }
  size()
  addEventListener('resize', size)
  addEventListener('pointermove', point, {passive: true})
  document.addEventListener('visibilitychange', run)
  calm.addEventListener('change', run)
  run()
  return {
    set(values) {
      if (!born) state.day = (values.day ?? 0) * 0.6 // the day is already breaking when the page appears
      born = true
      Object.assign(aim, values)
      if (calm.matches || still) run()
    },
    place(x, y, horizon) {
      sun = [x, y]
      ground = horizon
      if (calm.matches || still) draw()
    },
    kick(amount = 1) { if (!calm.matches) state.kick = Math.min(1.4, state.kick + amount) },
    // Rest while something covers it.
    rest(value) {
      still = value
      run()
    },
  }
}
