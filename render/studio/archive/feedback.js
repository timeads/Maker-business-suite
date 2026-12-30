/* Feedback: the last picture goes back into the next one, a little bigger, turned or
   recolored, so everything on the stage leaves trails that fold into themselves.
   It sits over whatever is up and knows nothing about where the picture comes from.

     const f = Feedback({ small });                       // small: the lighter one, for phones
     f.hear(L, R, rate, dt);                              // moves the signals on
     ctx.drawImage(f.draw(canvas, fx, dt), 0, 0);         // `fx` is plain data: Feedback.fix({...})
     f.free();

   Patches are part of `fx`: pf0 is what moves (a key of SOURCES), pt0 what it moves (a
   knob here, 'k:size' for a knob of the picture, or 'layer') and pa0 how much, -100 to 100.
   No clock and no random numbers but its own, so the same sound makes the same film. */
self.Feedback = (() => {
'use strict';
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), MOST = 6;
/* knobs go from 0 to 100. `mid` ones do nothing at 50 and pull either way from there */
const KNOBS = {
  strength: { name: 'Strength', at: 100 }, feed: { name: 'Picture in', at: 70 }, trail: { name: 'Trails', at: 80 }, zoom: { name: 'Zoom', at: 60, mid: 1 }, twist: { name: 'Twist', at: 54, mid: 1 },
  across: { name: 'Sideways', at: 50, mid: 1 }, up: { name: 'Up and down', at: 50, mid: 1 }, hue: { name: 'Color turn', at: 15 }, melt: { name: 'Melt', at: 0 }, split: { name: 'Color split', at: 0 }, grow: { name: 'Growth', at: 0 },
};
const MODES = { light: 'Light leaves trails', dark: 'Dark leaves trails', gaps: 'Fills the dark parts', lines: 'Outlines only', wash: 'Slow wash' };
const SIDES = { 0: 'None', 1: 'Two', 2: 'Four', 6: 'Six', 8: 'Eight', 12: 'Twelve' };
const SOURCES = { kick: 'Kick', beat: 'Any beat', low: 'Bass', mid: 'Melody', high: 'Cymbals', level: 'Loudness', jump: 'New value each beat', slow: 'Slow wave', wander: 'Wandering' };
const START = { on: false, mode: 'light', sides: 0, cx: 50, cy: 50, ...Object.fromEntries(Object.entries(KNOBS).map(([k, v]) => [k, v.at])) };
for (let i = 0; i < MOST; i++) Object.assign(START, { ['pf' + i]: '', ['pt' + i]: '', ['pa' + i]: 0 });

const NAME = /^(k:[a-z]{1,12}|layer)$/i, known = t => Object.hasOwn(KNOBS, t) || NAME.test(t);
/** Anything from outside is rebuilt field by field. */
function fix(o) {
  const s = { ...START }; if (!o || typeof o !== 'object') return s;
  for (const k in KNOBS) if (Number.isFinite(o[k])) s[k] = clamp(o[k], 0, 100); for (const k of ['cx', 'cy']) if (Number.isFinite(o[k])) s[k] = clamp(o[k], 0, 100);
  s.on = o.on === true; if (Object.hasOwn(MODES, o.mode)) s.mode = o.mode; if (Object.hasOwn(SIDES, o.sides)) s.sides = +o.sides;
  for (let i = 0; i < MOST; i++) if (Object.hasOwn(SOURCES, o['pf' + i]) && known(o['pt' + i])) { s['pf' + i] = o['pf' + i]; s['pt' + i] = o['pt' + i]; s['pa' + i] = Number.isFinite(o['pa' + i]) ? clamp(o['pa' + i], -100, 100) : 50; }
  return s;
}
const patches = s => { const l = []; for (let i = 0; i < MOST; i++) if (s['pf' + i]) l.push({ i, from: s['pf' + i], to: s['pt' + i], much: s['pa' + i] }); return l; };
/** The same settings with these patches and no others: [[from, to, much], ...] */
const wired = (s, l) => { const o = { ...s }; for (let i = 0; i < MOST; i++) { const p = l[i]; o['pf' + i] = p ? p[0] : ''; o['pt' + i] = p ? p[1] : ''; o['pa' + i] = p ? p[2] : 0; } return o; };

/* ways to begin. Each says only what differs from the start */
const P = (name, o, l) => ({ name, fx: wired({ ...START, on: true, ...o }, l) });
const PRESETS = {
  tunnel: P('Endless tunnel', { mode: 'light', feed: 92, trail: 86, zoom: 70, twist: 55, hue: 16 }, [['kick', 'zoom', 45], ['slow', 'twist', 18]]),
  stamp: P('Stamped by the kick', { mode: 'gaps', feed: 0, trail: 92, zoom: 66, twist: 50, hue: 10 }, [['kick', 'feed', 100], ['jump', 'twist', 22]]),
  whirl: P('Whirlpool', { mode: 'gaps', feed: 38, trail: 93, zoom: 41, twist: 68, hue: 14, melt: 12 }, [['low', 'twist', 28], ['wander', 'zoom', 14]]),
  smoke: P('Smoke', { mode: 'light', feed: 86, trail: 84, zoom: 54, twist: 50, up: 62, hue: 5, melt: 58 }, [['mid', 'melt', 45], ['wander', 'across', 25]]),
  wake: P('Rainbow wake', { mode: 'lines', feed: 90, trail: 91, zoom: 57, twist: 51, hue: 52, split: 22 }, [['high', 'split', 60], ['slow', 'across', 20], ['kick', 'zoom', 24]]),
  coral: P('Coral', { mode: 'lines', feed: 46, trail: 97, zoom: 51.5, twist: 50.5, hue: 9, grow: 64, melt: 6 }, [['low', 'grow', 22], ['slow', 'twist', 8]]),
  glass: P('Kaleidoscope', { mode: 'light', feed: 90, trail: 82, zoom: 62, twist: 58, hue: 20, sides: 6 }, [['jump', 'twist', 30], ['kick', 'zoom', 35]]),
  ghost: P('Ghosts', { mode: 'wash', feed: 34, trail: 97, zoom: 55, twist: 50, hue: 2, split: 14 }, [['beat', 'feed', 40]]),
};
/** Something nobody chose. */
function surprise(rnd = Math.random) {
  const any = l => l[Math.floor(rnd() * l.length)], r = (a, b) => Math.round(a + rnd() * (b - a)), odd = p => rnd() < p, l = [], to = ['zoom', 'twist', 'across', 'up', 'hue', 'melt', 'split', 'grow', 'feed'].sort(() => rnd() - .5), from = Object.keys(SOURCES).sort(() => rnd() - .5);
  for (let i = r(2, 4); i--; ) l.push([from[i], to[i], (odd(.25) ? -1 : 1) * r(18, 65)]);
  return wired({ ...START, on: true, mode: any(['light', 'light', 'gaps', 'gaps', 'lines', 'lines', 'wash']), sides: odd(.35) ? any([1, 2, 6, 8]) : 0, feed: r(35, 85), trail: r(78, 97), zoom: r(38, 72), twist: r(38, 64), across: odd(.3) ? r(38, 62) : 50, up: odd(.3) ? r(38, 64) : 50, hue: r(2, 55), melt: odd(.45) ? r(10, 65) : 0, split: odd(.4) ? r(8, 45) : 0, grow: odd(.3) ? r(30, 70) : 0 }, l);
}

/* where a patched value has got to: half the slider's length at full strength */
const moved = (v, to, l, sig) => { for (const p of l) if (p.to === to) v += sig[p.from] * p.much * .5; return clamp(v, 0, 100); };
/** The picture's own settings, with whatever is patched to them moved. The same object if nothing is. */
function turned(state, knobs, fx, sig) { if (!fx.on) return state; const l = patches(fx); let o = state; for (const [k] of knobs) if (can(k) && Number.isFinite(state[k]) && l.some(p => p.to === 'k:' + k)) { if (o === state) o = { ...state }; o[k] = moved(state[k], 'k:' + k, l, sig); } return o; }
/* a knob a patch may move: not how it hears, nor one that builds the picture again */
const can = k => !['react', 'points'].includes(k);
const layer = (v, fx, sig) => (fx.on ? moved(v, 'layer', patches(fx), sig) : v);

const VERT = '#version 300 es\nout vec2 v;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);v=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
const STEP = `#version 300 es
precision highp float;
in vec2 v;out vec4 o;
uniform sampler2D src,was;uniform vec2 px,mid,drift;uniform float asp,zoom,turn,decay,hue,melt,split,grow,feed,sides,time,fps;uniform int mode;
const vec3 Y=vec3(.299,.587,.114);
vec2 fold(vec2 p){                       /* mirrors: the picture is folded round its middle */
  if(sides<.5)return p;vec2 q=(p-mid)*vec2(asp,1.);
  if(sides<1.5)q.x=abs(q.x);else if(sides<2.5)q=abs(q);
  else{float n=3.14159265/sides,a=atan(q.x,q.y);a=abs(mod(a+n,2.*n)-n);q=length(q)*vec2(sin(a),cos(a));}
  return q/vec2(asp,1.)+mid;}
vec2 flow(vec2 p){                       /* a slow stream with no sources in it, so it stirs and never piles up */
  vec2 q=p*vec2(asp,1.)*5.;float t=time*.35;vec2 f=vec2(0.);float a=1.;
  for(int i=0;i<@N@;i++){f+=a*vec2(cos(q.y*1.3+t+q.x*.4),-cos(q.x*1.1-t*1.2+q.y*.5));q=mat2(.8,.6,-.6,.8)*q*1.9+3.1;a*=.6;}
  return f;}
vec3 back(vec2 p,float k){p=(p-mid)*vec2(asp,1.);float c=cos(turn),s=sin(turn);p=mat2(c,s,-s,c)*p*zoom*(1.+k);p=p/vec2(asp,1.)+mid-drift;return texture(was,p).rgb;}
vec3 spin(vec3 c,float a){               /* hue, turned without changing how light it is */
  float y=dot(c,Y),i=dot(c,vec3(.596,-.274,-.322)),q=dot(c,vec3(.211,-.523,.312)),k=cos(a),s=sin(a);vec2 z=mat2(k,s,-s,k)*vec2(i,q);
  return vec3(y+.956*z.x+.621*z.y,y-.272*z.x-.647*z.y,y-1.106*z.x+1.703*z.y);}
vec3 fit(vec3 c){                        /* too strong a color is paled, never clipped: clipping would add light on every round */
  float y=dot(c,Y);if(y<=0.)return vec3(0.);if(y>=1.)return vec3(1.);float lo=min(c.r,min(c.g,c.b)),hi=max(c.r,max(c.g,c.b));if(lo<0.)c=y+(c-y)*y/(y-lo);if(hi>1.)c=y+(c-y)*min(1.,(1.-y)/(max(c.r,max(c.g,c.b))-y));return c;}
void main(){
  vec2 p=fold(v),b=p;if(melt>0.)b+=flow(p)*melt;
  vec3 s=texture(src,p).rgb,w=back(b,0.);
  if(split>0.){w.r=back(b,-split).r;w.b=back(b,split).b;}
  if(grow>0.){                            /* soften, then exaggerate what is left: round and round, that grows */
    vec2 r=px*5.;vec3 m=vec3(0.);for(int i=0;i<@T@;i++){float a=6.2831853*float(i)/float(@T@);m+=back(b+r*vec2(cos(a),sin(a)),0.);}
    m/=float(@T@);float k=min(1.,grow*2.);w=mix(w,m,.3*k);float y=clamp(dot(w,Y)+grow*dot(w-m,Y),0.,.7);vec3 h=pow(m/max(max(m.r,max(m.g,m.b)),.02),vec3(1.25))*(1.+.1*cos(6.2831853*(p.x*.6+p.y*.35+time*.04+vec3(0.,.33,.67))));w=mix(w,h*y/max(dot(h,Y),.45),k);}
  if(hue!=0.){w=spin(w,hue);w=mix(vec3(dot(w,Y)),w,1.+.012*fps);}
  w=fit(w);
  vec3 c;float l=dot(s,Y);
  if(mode==0){vec3 a=s*feed,z=w*decay;c=mix(a,z,smoothstep(-.03,.03,dot(z-a,Y)));}   /* the lighter of the two, whole, so its color stays */
  else if(mode==1)c=min(mix(vec3(1.),s,feed),1.-(1.-w)*decay);
  else if(mode==2)c=mix(w*decay,s,smoothstep(.1,.45,l)*feed);
  else if(mode==3){vec2 e=px*1.5;vec3 X=texture(src,p+vec2(e.x,0.)).rgb-texture(src,p-vec2(e.x,0.)).rgb,Z=texture(src,p+vec2(0.,e.y)).rgb-texture(src,p-vec2(0.,e.y)).rgb;
    float g=smoothstep(.12,.55,length(X)+length(Z));vec3 k=s/max(max(s.r,max(s.g,s.b)),.25);c=mix(w*decay,k,g*feed);}
  else c=mix(w*mix(1.,decay,.4),s,1.-pow(1.-feed*feed*.3,fps));
  o=vec4(clamp(c,0.,1.),1.);}`;
const SHOW = '#version 300 es\nprecision highp float;in vec2 v;out vec4 o;uniform sampler2D src,was;uniform float strength;void main(){o=vec4(mix(texture(src,v).rgb,texture(was,v).rgb,strength),1.);}';

/** What a patch can be joined to, heard: most signals go from 0 to 1, and the last three from -1 to 1. Shared with the glitch (glitch.js). */
function Ears() {
  const ear = new Ear(), sig = { kick: 0, beat: 0, low: 0, mid: 0, high: 0, level: 0, jump: 0, slow: 0, wander: 0 }; let base = 0, rest = 9, count = 0, aim = 0, now = 0, seed = 11; const dice = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  function hear(L, R, rate, dt) {
    ear.hear(L, R, rate, dt); now += dt; rest += dt; if (ear.low - base > .2 && rest > .16 && !ear.quiet) { rest = 0; sig.kick = 1; } else sig.kick *= Math.exp(-dt * 6.5); base += (ear.low - base) * (1 - Math.exp(-dt * 9));
    for (const k of ['low', 'mid', 'high', 'level']) sig[k] = ear[k]; sig.beat = ear.hit; if (ear.count !== count) { count = ear.count; aim = dice() * 2 - 1; } sig.jump += (aim - sig.jump) * (1 - Math.exp(-dt * 12)); sig.slow = Math.sin(now * .52); sig.wander = (Math.sin(now * .37 + 1) + Math.sin(now * .83 + 4) + Math.sin(now * 1.31)) / 3; return sig;
  }
  return { sig, hear };
}
function make({ small = false } = {}) {
  const canvas = document.createElement('canvas'), { sig, hear } = Ears(), most = small ? 960 : 1920; let gl = null, A, B, step, show, pic, kind, time = 0, fresh = true, gone = false;
  const tex = (w, h) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT], [gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (w) gl.texImage2D(gl.TEXTURE_2D, 0, kind[0], w, h, 0, gl.RGBA, kind[1], null); return t; };
  const sheet = (w, h) => { const t = tex(w, h), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && kind[1] !== gl.UNSIGNED_BYTE) { gl.deleteTexture(t); gl.deleteFramebuffer(f); kind = [gl.RGBA8, gl.UNSIGNED_BYTE]; return sheet(w, h); } gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return { t, f, w, h }; };
  const wipe = s => { if (s) { gl.deleteTexture(s.t); gl.deleteFramebuffer(s.f); } };
  function program(frag) { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i--; ) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; }
  function start() {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); if (!gl) throw Error('webgl2'); kind = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float') ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE];
    const fill = s => s.replaceAll('@N@', small ? 2 : 4).replaceAll('@T@', small ? 5 : 10); step = program(fill(STEP)); show = program(SHOW); gl.bindVertexArray(gl.createVertexArray()); pic = tex(); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); A = B = null; fresh = true;
  }
  /* a computer can take its graphics back at any time. The next frame begins again from nothing */
  let lost = false; canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; lost = true; }); canvas.addEventListener('webglcontextrestored', () => { lost = false; });
  const bind = (n, t) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); };
  function paint(pr, to, was, set) { gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.useProgram(pr.p); bind(0, pic); bind(1, was); gl.uniform1i(pr.u.src, 0); gl.uniform1i(pr.u.was, 1); for (const k in set) { const l = pr.u[k], v = set[k]; if (l === undefined) continue; if (Array.isArray(v)) gl.uniform2f(l, ...v); else if (k === 'mode') gl.uniform1i(l, v); else gl.uniform1f(l, v); } gl.drawArrays(gl.TRIANGLES, 0, 3); }
  const pull = (v, pow) => { const x = (v - 50) / 50; return Math.sign(x) * Math.abs(x) ** pow; };
  /** The next frame, made from this picture and the last frame. */
  function draw(from, fx, dt) {
    if (gone || lost) return from; if (!gl) start();
    const k = Math.min(1, most / Math.max(from.width, from.height)), W = Math.max(2, Math.round(from.width * k)), H = Math.max(2, Math.round(from.height * k));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pic); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
    if (!A || A.w !== W || A.h !== H) { const old = A; wipe(B); A = sheet(W, H); B = sheet(W, H); canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H); if (old && !fresh) paint(show, A.f, old.t, { strength: 1 }); wipe(old); }
    if (fresh) { fresh = false; for (const s of [A, B]) { gl.bindFramebuffer(gl.FRAMEBUFFER, s.f); const c = fx.mode === 'dark' ? 1 : 0; gl.clearColor(c, c, c, 1); gl.clear(gl.COLOR_BUFFER_BIT); } }
    const l = patches(fx), at = {}, n = clamp(dt * 60, .05, 4); for (const x in KNOBS) at[x] = moved(fx[x], x, l, sig); time += dt * (1 + sig.level); this.at = at;
    paint(step, B.f, A.t, { px: [1 / W, 1 / H].map(x => x * Math.max(1, Math.max(W, H) / 1100)), mid: [fx.cx / 100, 1 - fx.cy / 100], drift: [pull(at.across, 1.5) * .02 * n, pull(at.up, 1.5) * .02 * n], asp: W / H, zoom: Math.exp(-pull(at.zoom, 1.6) * .075 * n), turn: pull(at.twist, 1.6) * .09 * n, decay: Math.pow(.998 - .22 * (1 - at.trail / 100) ** 1.7, n), hue: (at.hue / 100) ** 1.5 * .2 * n, melt: (at.melt / 100) ** 1.5 * .0075 * n, split: (at.split / 100) ** 1.5 * .014 * n, grow: at.grow < 1 ? 0 : (at.grow / 100) * 1.7 * Math.min(1.5, n), feed: at.feed / 100, sides: fx.sides, time, fps: n, mode: Object.keys(MODES).indexOf(fx.mode) });
    [A, B] = [B, A]; paint(show, null, A.t, { strength: at.strength / 100 }); return canvas;
  }
  return { canvas, sig, at: {}, hear, draw, clear() { fresh = true; }, free() { gone = true; try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (e) {} } };
}
return Object.assign(make, { KNOBS, MODES, SIDES, SOURCES, PRESETS, START, MOST, fix, patches, wired, moved, surprise, turned, layer, can, Ears });
})();
