/* A picture that is never wiped clean. Bars and squares hang together and are thrown
   about by the sound, and each step is drawn over the last in the opposite ink, so
   where they have been is left as black and white lines. Under it is a broken
   television: blocks of color that get eaten, dragged and put back wrong.

     const f = new Flash(canvas, { seed: 7 });  f.palette('Broken TV');  f.motion = 'bounce';
     f.resize(1080, 1920);  f.hear(L, R, rate, dt);  f.draw(dt);

   It flashes. Whoever shows it passes it through Steady unless they were asked not to. */
{
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, TAU = Math.PI * 2, STEP = 1 / 60;
/* the two inks, then four colors. A set may have two more. */
const PALETTES = {
  'Broken TV': ['#000000', '#ffffff', '#ff1f10', '#00c81e', '#1512ff', '#fff000'], 'Black and white': ['#050505', '#ffffff', '#050505', '#ffffff', '#8a8a8a', '#ffffff'], Thermal: ['#0b0014', '#fff7d6', '#ff2a00', '#ffb000', '#5b00c8', '#ff3d9a'],
  Toxic: ['#07140a', '#f0ffd9', '#8cff00', '#ff2fa0', '#00a87a', '#e8ff3c'], Copier: ['#101010', '#fbf6ea', '#ff0050', '#fbf6ea', '#101010', '#ffe600'], Ultramarine: ['#050a3c', '#f4f6ff', '#1f3bff', '#ff5a36', '#8fb7ff', '#ffd21f'],
  Print: ['#1b1230', '#fff6e4', '#00a9ea', '#f2059f', '#fff000', '#1b1230'], Rust: ['#1a0c06', '#fdeedd', '#d8481c', '#ebb45a', '#3f7f7a', '#7a1f12'], Candy: ['#2a0622', '#fff0f7', '#ff2f8e', '#00b4d8', '#ffc62e', '#8f5bff'], Moss: ['#0d1c12', '#f1f6dc', '#4f8a3a', '#e8703a', '#c9d64a', '#1f4f5c'],
};
const MORE = { 'Broken TV': ['#00e4ff', '#ff25f2'] };
const MOTIONS = { bounce: 'Bounce', arms: 'Arms', rope: 'Rope', web: 'Web', orbit: 'Orbit', sweep: 'Sweep', swarm: 'Swarm' };
const UNDERS = { blocks: 'Color blocks', mono: 'Black and white', bars: 'Bars', picture: 'Pictures', blank: 'Nothing' };
const FOLDS = { none: 'None', two: 'Left and right', four: 'Four ways', turn: 'Upside down twin' };

const HEAD = '#version 300 es\nprecision highp float;\n', FULL = HEAD + 'in vec2 p;out vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const HASH = 'float h1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}';
/* one step of what is underneath: some of it is put back, some is dragged, most is left as it was. Alpha is 1 where a bar has been. */
const UNDER = HEAD + `in vec2 uv;out vec4 o;uniform sampler2D was,pic;uniform vec2 res,fit;uniform vec4 cell;uniform vec2 lev;uniform int kind;uniform float tick,eat,drag,all,sd;uniform vec3 ink[8];${HASH}
vec3 color(vec2 b,float e){float r=h1(b*1.7+e*3.1);return r<.2?ink[1]:r<.4?ink[0]:ink[2+int(h1(b.yx+e*7.7)*5.99)];}
vec3 field(vec2 px,float e){
 if(kind==0||kind==1){vec2 big=floor(px/48.);float r=h1(big+e*.37+sd);vec2 s=r<.18?vec2(4.,3.):r<.45?vec2(12.,6.):r<.62?vec2(6.,12.):r<.86?vec2(16.,12.):vec2(48.,8.);vec2 b=floor(px/s);if(kind==0)return color(b+sd,e);return h1(b+e+sd)<.5?ink[0]:ink[1];}
 if(kind==2){float r=h1(vec2(floor(e*.5),sd+4.));float a=r<.5?px.x:px.y,c=floor(a/ (2.+floor(h1(vec2(floor(a/18.),sd+e))*5.)));return color(vec2(c,9.),floor(e*.25));}
 if(kind==3){vec2 q=(floor(px/2.)*2.+1.)/res;q=.5+(vec2(q.x,1.-q.y)-.5)*fit;vec4 t=texture(pic,cell.xy+clamp(q,.004,.996)*cell.zw);vec3 c=clamp((t.rgb-lev.x)/(lev.y-lev.x),0.,1.);if(t.a<.5)return color(floor(px/12.),e);ivec2 i=ivec2(mod(floor(px/2.),4.));int m[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);c+=(float(m[i.y*4+i.x])/16.-.5)*.5;float bd=9.;vec3 g=ink[0];for(int k=0;k<8;k++){vec3 d=c-ink[k];float v=dot(d,d);if(v<bd){bd=v;g=ink[k];}}return g;}
 return ink[int(mod(floor(e*.12),2.))==0?0:1];}
void main(){vec2 px=floor(uv*res);if(all>0.){o=vec4(field(px,floor(tick/9.)),0.);return;}
 vec2 big=floor(px/20.);float r=h1(big+floor(tick/5.)*.31);vec2 s=r<.3?vec2(5.,4.):r<.6?vec2(10.,10.):r<.9?vec2(20.,5.):vec2(5.,20.),b=floor(px/s);float q=h1(b+tick*.173);vec4 c=texelFetch(was,ivec2(px),0);
 if(q<eat)c=vec4(field(px,floor(tick/9.)),0.);
 else if(q<eat+drag){vec2 d=(vec2(h1(b+tick),h1(b.yx+tick))-.5)*2.;d=abs(d.x)>abs(d.y)?vec2(d.x,0.):vec2(0.,d.y);c=texelFetch(was,ivec2(mod(px+floor(d*26.)+res,res)),0);if(h1(b+tick*2.)<.18)c.rgb=c.gbr;}
 o=c;}`;
const BAR_V = HEAD + 'in vec2 p;in vec4 seg;in vec4 ink;in float wide;uniform vec2 res;out vec4 c;void main(){vec2 d=seg.zw-seg.xy;float l=length(d);d=l>.001?d/l:vec2(1.,0.);vec2 n=vec2(-d.y,d.x),q=mix(seg.xy,seg.zw,p.x*.5+.5)+n*p.y*wide*.5+d*p.x*wide*.15;c=ink;gl_Position=vec4(q/res*2.-1.,0.,1.);}', BAR_F = HEAD + 'in vec4 c;out vec4 o;void main(){o=c;}';
const LAST = HEAD + `in vec2 uv;out vec4 o;uniform sampler2D was,over,text,wave;uniform vec2 res,size;uniform int fold;uniform float hit,torn,split,flip,tick,line,words,punch;uniform vec3 ink[8];uniform vec4 box;${HASH}
vec3 at(vec2 q){ivec2 i=ivec2(clamp(floor(q*res),vec2(0.),res-1.));vec4 v=texelFetch(over,i,0);vec3 c=texelFetch(was,i,0).rgb;return mix(c,v.rgb,v.a);}
void main(){vec2 q=(uv-.5)*(1.-punch)+.5;float row=floor(q.y*46.);if(h1(vec2(row,floor(tick/4.)))<torn)q.x=fract(q.x+(h1(vec2(row,floor(tick/4.)+7.))-.5)*.22*(.4+torn));
 if(fold==1)q.x=.5-abs(q.x-.5);else if(fold==2)q=.5-abs(q-.5);else if(fold==3&&q.y<.5)q=1.-q;
 vec3 c=split>0.004?vec3(at(q+vec2(split,0.)).r,at(q).g,at(q-vec2(split,0.)).b):at(q);
 if(flip>0.){vec2 b=floor(uv*vec2(5.,9.));if(h1(b+floor(tick/6.)*1.3)<flip)c=1.-c;}
 if(line>0.){float x=floor(uv.x*res.x)/res.x,g=.16*line,y0=.42+texture(wave,vec2(x,.5)).r*g,y1=.42+texture(wave,vec2(x+1./res.x,.5)).r*g,w=max(1.5,size.x/330.)/size.y;if(uv.y>min(y0,y1)-w&&uv.y<max(y0,y1)+w)c=ink[2];}
 if(words>0.){vec2 t=(uv-box.xy)/box.zw;if(t.x>0.&&t.x<1.&&t.y>0.&&t.y<1.){vec4 w=texture(text,vec2(t.x,1.-t.y));c=mix(c,w.rgb/max(w.a,.001),w.a);}}
 o=vec4(c,1.);}`;

const program = (gl, v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); } return { p, u, at: n => gl.getAttribLocation(p, n) }; };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

self.Flash = class Flash {
  constructor(canvas, { seed = 1, small = false } = {}) {
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true }); if (!gl) throw Error('no WebGL 2'); this.canvas = canvas; this.small = small; this.ear = new Ear();
    this.motion = 'bounce'; this.under = 'blocks'; this.fold = 'none'; this.react = 1; this.speed = 1; this.many = .4; this.wide = .4; this.gap = .2; this.fine = .5; this.damage = .5; this.hold = .5; this.flash = .3; this.line = true; this.words = true; this.time = 0; this.w = this.h = 2; this.items = [];
    this.pu = program(gl, FULL, UNDER); this.pb = program(gl, BAR_V, BAR_F); this.pl = program(gl, FULL, LAST);
    this.flat = gl.createVertexArray(); gl.bindVertexArray(this.flat); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.quad = gl.createVertexArray(); gl.bindVertexArray(this.quad); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.MOST = 900; this.bars = new Float32Array(this.MOST * 9); this.barB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.barB); gl.bufferData(gl.ARRAY_BUFFER, this.bars.byteLength, gl.DYNAMIC_DRAW); for (const [n, s, o] of [['seg', 4, 0], ['ink', 4, 16], ['wide', 1, 32]]) { const l = this.pb.at(n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, gl.FLOAT, false, 36, o); gl.vertexAttribDivisor(l, 1); } gl.bindVertexArray(null);
    const tex = this.tex = f => { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, f); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); return x; };
    this.fb = gl.createFramebuffer(); this.pages = [0, 1, 2].map(() => tex(gl.NEAREST)); this.waveT = tex(gl.NEAREST); this.waveD = new Uint8Array(256 * 4); this.textT = tex(gl.LINEAR); this.strip = Object.assign(document.createElement('canvas'), { width: 640, height: 400 }); this.tg = this.strip.getContext('2d'); this.said = -9; this.none = tex(gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); this.palette('Broken TV'); this.again(seed);
  }
  again(seed) { this.seed = seed; this.dice = Cast.dice(seed); this.tick = 0; this.left = 0; this.burst = 0; this.pull = 0; this.shot = null; this.seen = this.ear.count; this.nodes = []; this.made = ''; this.clean = true; this.punch = 0; this.torn = 0; this.flip = 0; this.sinceFlip = 9; this.kick = [0, 0]; }
  palette(name) { this.pal = name; const p = PALETTES[name]; this.ink = [...p, ...(MORE[name] || [p[2], p[4]])].map(rgb); }
  cast(items) { const gl = this.gl; for (const i of this.items) gl.deleteTexture(i.tex); this.items = items.map(i => { const tex = this.tex(gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, i.image); return { ...i, sw: i.image.width, sh: i.image.height, image: null, tex }; }); this.next(); if (this.under === 'picture') this.clean = true; }
  next() { const n = this.items.length, r = this.dice; if (!n) return; let i = Math.floor(r() * n); if (this.shot && n > 1 && this.items[i] === this.shot.it) i = (i + 1) % n; const it = this.items[i]; this.shot = { it, at: this.time, off: Math.floor(r() * it.n / it.run) * it.run, start: Math.floor(r() * it.run), zoom: it.kind === 'cut' ? 1.05 : mix(1, 1.8, r()) }; }
  resize(w, h) { if (w !== this.w || h !== this.h) { this.canvas.width = this.w = w; this.canvas.height = this.h = h; } this.grid(); }
  /** The picture is made of big squares, about this many across the short side. */
  grid() { const gl = this.gl, s = Math.round(mix(96, 340, this.fine ** 1.3)), k = s / Math.min(this.w, this.h), W = Math.max(8, Math.round(this.w * k)), H = Math.max(8, Math.round(this.h * k)); if (W === this.W && H === this.H) return; const X = this.W ? W / this.W : 1, Y = this.H ? H / this.H : 1; for (const n of this.nodes) { n.x *= X; n.y *= Y; n.px *= X; n.py *= Y; } this.W = W; this.H = H; this.clean = true; for (const t of this.pages) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); } }
  hear(L, R, rate, dt) { this.ear.hear(L, R, rate, dt); }
  bump() { this.shock(1.3); this.burst = .5; this.next(); } turn(x, y) { this.kick[0] += x * .25; this.kick[1] -= y * .25; }
  /** A knock that throws everything. */
  shock(p) { const r = this.dice, u = Math.min(this.W, this.H); for (const n of this.nodes) { const a = r() * TAU, v = u * p * mix(.4, 1.5, r()); n.vx += Math.cos(a) * v; n.vy += Math.abs(Math.sin(a)) * v * 1.4; } this.spin = (this.spin || 1) * (r() < .3 ? -1 : 1); }

  /* ---------- what moves ---------- */
  build() {
    const key = this.motion + Math.round(this.many * 40), r = this.dice, { W, H } = this; if (key === this.made) return; this.made = key; const n = this.motion === 'arms' ? Math.round(mix(3, 9, this.many)) : this.motion === 'rope' ? Math.round(mix(6, 26, this.many)) : this.motion === 'sweep' ? Math.round(mix(2, 12, this.many)) : this.motion === 'swarm' ? Math.round(mix(14, 90, this.many)) : Math.round(mix(4, 18, this.many)), u = Math.min(W, H);
    this.nodes = Array.from({ length: n }, (_, i) => { const x = mix(.15, .85, r()) * W, y = mix(.3, .9, r()) * H; return { x, y, px: x, py: y, vx: (r() - .5) * u, vy: (r() - .5) * u, a: r() * TAU, s: mix(.5, 1.6, r()) * (r() < .5 ? -1 : 1), l: mix(.12, .34, r()), k: r(), c: r() < .3 ? 2 + Math.floor(r() * 4) : 0 }; }); this.links = [];
    if (this.motion === 'bounce' || this.motion === 'orbit') for (let i = 1; i < n; i++) { this.links.push([i, i - 1]); if (r() < .3) this.links.push([i, Math.floor(r() * i)]); } if (this.motion === 'rope') for (let i = 1; i < n; i++) this.links.push([i, i - 1]);
  }
  /** One sixtieth of a second. */
  step(dt) {
    const e = this.ear, k = this.react, { W, H, nodes: N, dice: r } = this, u = Math.min(W, H), t = this.time, low = clamp(e.low * k, 0, 1.6), mid = clamp(e.mid * k, 0, 1.6), high = clamp(e.high * k, 0, 1.6), go = .22 + low * .7 + mid * .35, m = this.motion; for (const n of N) { n.px = n.x; n.py = n.y; }
    if (m === 'bounce') { for (const n of N) { n.vy -= u * 1.5 * dt; n.vx += this.kick[0] * u * dt * 4; n.vy += this.kick[1] * u * dt * 4; n.x += n.vx * dt * go; n.y += n.vy * dt * go; const b = .92 + low * .12, p = 4; if (n.x < p) { n.x = p; n.vx = Math.abs(n.vx) * b; } if (n.x > W - p) { n.x = W - p; n.vx = -Math.abs(n.vx) * b; } if (n.y < p) { n.y = p; n.vy = Math.max(Math.abs(n.vy) * .86, u * (.7 + low * 1.3)); } if (n.y > H - p) { n.y = H - p; n.vy = -Math.abs(n.vy) * .7; } const v = Math.hypot(n.vx, n.vy), top = u * 2.4; if (v > top) { n.vx *= top / v; n.vy *= top / v; } } }
    else if (m === 'orbit') { const cx = W / 2 + Math.sin(t * .6) * W * .16, cy = H / 2 + Math.cos(t * .47) * H * .14; N.forEach((n, i) => { n.a += dt * n.s * go * 1.5 * (this.spin || 1); const R = u * (.14 + .4 * (i + .5) / N.length) * (.75 + low * .5), wob = 1 + .35 * Math.sin(t * .7 + n.k * 9); n.x = mix(n.x, cx + Math.cos(n.a) * R * wob, .2); n.y = mix(n.y, cy + Math.sin(n.a) * R * (H > W ? 1.5 : 1), .2); }); }
    else if (m === 'arms') { const h = N[0]; h.x = mix(h.x, W * (.5 + .22 * Math.sin(t * .31)), .04); h.y = mix(h.y, H * (.5 + .2 * Math.cos(t * .23)), .04); const all = N.reduce((s, n, i) => s + (i ? n.l : 0), 0); for (let i = 1; i < N.length; i++) { const n = N[i], p = N[i - 1], L = Math.max(W, H) * .5 * n.l / Math.max(.6, all) * (1 + low * .25) * 1.15; n.a += dt * n.s * go * (1 + i * .35) * (this.spin || 1); n.x = p.x + Math.cos(n.a) * L; n.y = p.y + Math.sin(n.a) * L; } }
    else if (m === 'rope') { const L = H * .95 / N.length, h = N[0]; h.x = mix(h.x, W * (.5 + .46 * Math.sin(t * 1.9)), .08 + low * .1); h.y = mix(h.y, H * (.82 + .14 * Math.sin(t * 2.7)), .1); for (const n of N.slice(1)) { n.vy -= u * 1.1 * dt; n.vx *= .996; n.vy *= .996; n.x += n.vx * dt; n.y += n.vy * dt; } for (let q = 0; q < 6; q++) for (let i = 1; i < N.length; i++) { const a = N[i - 1], b = N[i], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - L) / d; if (i > 1) { a.x += dx * f * .5; a.y += dy * f * .5; b.x -= dx * f * .5; b.y -= dy * f * .5; } else { b.x -= dx * f; b.y -= dy * f; } } for (const n of N.slice(1)) { n.x = clamp(n.x, 2, W - 2); n.y = clamp(n.y, 2, H - 2); n.vx = (n.x - n.px) / dt; n.vy = (n.y - n.py) / dt; } }
    else if (m === 'web') { for (const n of N) { n.a += (r() - .5) * .5; n.vx = mix(n.vx, Math.cos(n.a) * u * go * .7, .05); n.vy = mix(n.vy, Math.sin(n.a) * u * go * .7, .05); n.x += n.vx * dt; n.y += n.vy * dt; if (n.x < 3 || n.x > W - 3) { n.vx *= -1; n.a = Math.PI - n.a; n.x = clamp(n.x, 3, W - 3); } if (n.y < 3 || n.y > H - 3) { n.vy *= -1; n.a = -n.a; n.y = clamp(n.y, 3, H - 3); } } if (this.tick % 6 === 0) { this.links = []; N.forEach((n, i) => { const near = N.map((q, j) => [Math.hypot(q.x - n.x, q.y - n.y), j]).filter(q => q[1] !== i).sort((a, b) => a[0] - b[0]); for (const [, j] of near.slice(0, 2)) if (!this.links.some(l => (l[0] === j && l[1] === i))) this.links.push([i, j]); }); } }
    else if (m === 'sweep') N.forEach((n, i) => { n.a += dt * n.s * go * .55 * (this.spin || 1); const z = i % 3, p = ((n.a / TAU * 2) % 1 + 1) % 1, q = p < .5 ? p * 2 : 2 - p * 2; n.x = z === 0 ? q * W : z === 1 ? W / 2 : W * (.5 + Math.cos(n.a) * .3); n.y = z === 1 ? q * H : z === 0 ? H / 2 : H * (.5 + Math.sin(n.a * .7) * .3); n.z = z; });
    else { const cx = W * (.5 + .34 * Math.sin(t * .7)), cy = H * (.5 + .34 * Math.sin(t * .53 + 1)); for (const n of N) { const dx = cx - n.x, dy = cy - n.y, d = Math.hypot(dx, dy) || 1, f = u * (2.6 + low * 3); n.vx += (dx / d * f - dy / d * f * n.s * .7) * dt; n.vy += (dy / d * f + dx / d * f * n.s * .7) * dt; const v = Math.hypot(n.vx, n.vy), top = u * (.7 + go * .7); if (v > top) { n.vx *= top / v; n.vy *= top / v; } n.x += n.vx * dt; n.y += n.vy * dt; } }
    this.kick[0] *= .8; this.kick[1] *= .8; return high;
  }
  add(x, y, X, Y, wide, ink, a = 1) { if (this.nb < this.MOST) this.bars.set([x, y, X, Y, ink[0], ink[1], ink[2], a, wide], this.nb++ * 9); }
  /** The bars and squares as they are now: in one ink or the other to leave a mark, or in gray to show where they are. */
  lay(high, now) {
    const I = this.ink, on = Math.floor(this.tick / Math.max(1, Math.round(mix(1, 7, this.gap)))) % 2, a = I[on], b = I[1 - on], gray = [.42, .42, .42], u = Math.min(this.W, this.H), w = Math.max(1.5, u * mix(.008, .1, this.wide ** 1.4)) * (1 + this.ear.low * this.react * .35), N = this.nodes, m = this.motion; this.nb = 0;
    if (m === 'sweep') { for (const n of N) { const s = now ? gray : n.c ? (on ? I[n.c] : I[0]) : a, L = this.W + this.H; if (n.z === 0) this.add(n.x, -4, n.x, this.H + 4, w, s, now ? .8 : 1); else if (n.z === 1) this.add(-4, n.y, this.W + 4, n.y, w, s, now ? .8 : 1); else this.add(n.x - Math.cos(n.a) * L, n.y - Math.sin(n.a) * L, n.x + Math.cos(n.a) * L, n.y + Math.sin(n.a) * L, w * .7, s, now ? .8 : 1); } return; }
    if (m === 'swarm') { for (const n of N) { const s = w * (.7 + n.k) + 1; this.add(n.px, n.py, n.x + .01, n.y, s, now ? gray : n.c ? (on ? I[n.c] : b) : a); } return; }
    if (m === 'arms') for (let i = 1; i < N.length; i++) this.add(N[i - 1].x, N[i - 1].y, N[i].x, N[i].y, w, now ? [.3 + N[i].k * .4, .3 + N[i].k * .4, .3 + N[i].k * .4] : a, now ? .85 : 1); else for (const [i, j] of this.links) { const g = .3 + N[i].k * .4; this.add(N[i].x, N[i].y, N[j].x, N[j].y, w, now ? [g, g, g] : a, now ? .85 : 1); }
    const s = Math.max(3, w * .8 + u * .018 + high * u * .012); if (now || this.tick % 3 === 0) for (const n of N) { const q = (z, c) => this.add(n.x - z / 2, n.y, n.x + z / 2, n.y, z / 1.0, c); q(s * 1.5, now ? I[0] : b); q(s * 1.05, now ? [.6, .6, .6] : a); q(s * .55, n.c ? I[n.c] : b); }
  }
  ship(tex, wipe) { const gl = this.gl, { p, u } = this.pb; gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.viewport(0, 0, this.W, this.H); if (wipe) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } gl.useProgram(p); gl.uniform2f(u.res, this.W, this.H); gl.bindVertexArray(this.quad); gl.bindBuffer(gl.ARRAY_BUFFER, this.barB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.bars, 0, this.nb * 9); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.nb); }
  /** What is underneath moves on by one step. */
  spoil(eat, drag, all) {
    const gl = this.gl, { p, u } = this.pu, s = this.shot; gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pages[1], 0); gl.viewport(0, 0, this.W, this.H); gl.useProgram(p); gl.bindVertexArray(this.flat); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, s ? s.it.tex : this.none); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.pages[0]); gl.uniform1i(u.was, 0); gl.uniform1i(u.pic, 1); gl.uniform2f(u.res, this.W, this.H); const kind = ['blocks', 'mono', 'bars', 'picture', 'blank'].indexOf(this.under); gl.uniform1i(u.kind, kind === 3 && !s ? 0 : kind); gl.uniform1f(u.tick, this.tick); gl.uniform1f(u.eat, eat); gl.uniform1f(u.drag, drag); gl.uniform1f(u.all, all ? 1 : 0); gl.uniform1f(u.sd, this.seed % 977); gl.uniform3fv(u.ink, this.ink.flat());
    if (s) { const it = s.it, m = it.run * 2 - 2, x = s.start + Math.floor((this.time - s.at) * it.fps), y = m > 0 ? x % m : 0, f = it.n < 2 ? 0 : it.mine ? s.off + Math.min(it.run - 1, y < it.run ? y : m - y) : x % it.n, S = it.w / it.h, A = this.W / this.H, z = 1 / s.zoom; gl.uniform4f(u.cell, (f % it.cols) * it.w / it.sw, Math.floor(f / it.cols) * it.h / it.sh, it.w / it.sw, it.h / it.sh); gl.uniform2f(u.fit, it.kind === 'cut' ? (A < S ? 1 : A / S) : (A < S ? A / S : 1) * z, it.kind === 'cut' ? (A < S ? S / A : 1) : (A < S ? 1 : S / A) * z); gl.uniform2f(u.lev, ...it.levels); }
    gl.drawArrays(gl.TRIANGLES, 0, 3); [this.pages[0], this.pages[1]] = [this.pages[1], this.pages[0]];
  }
  /** What it is reading, in its own corner. */
  read() {
    if (this.time - this.said < .12) return; this.said = this.time; const g = this.tg, e = this.ear, pc = x => (x * 100).toFixed(1).padStart(5) + '%', I = PALETTES[this.pal], c = this.strip; g.clearRect(0, 0, c.width, c.height); g.textBaseline = 'top'; const put = (t, y, px, ink) => { g.font = `${px}px VT323,"Courier New",monospace`; g.fillStyle = I[0]; g.fillRect(0, y, g.measureText(t).width + 18, px * .96); g.fillStyle = ink; g.fillText(t, 9, y - px * .04); }; put(pc(e.level).trim() + ' level', 0, 96, I[2] === I[0] ? I[1] : I[2]);
    [`low ${pc(e.low).trim()}  mid ${pc(e.mid).trim()}  high ${pc(e.high).trim()}`, `hit ${String(e.count % 10000).padStart(4, '0')}   last ${e.since.toFixed(2)} s ago`, `${MOTIONS[this.motion].toLowerCase()} / ${this.nodes.length} points / ${this.nb} marks`, `step ${this.tick}   grid ${this.W} x ${this.H}`].forEach((t, i) => put(t, 96 + i * 42, 44, I[1])); const gl = this.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.textT); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  draw(dt) {
    const gl = this.gl, e = this.ear, k = this.react; this.grid(); this.build(); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    if (e.count !== this.seen) { this.seen = e.count; const p = e.power * Math.min(1.5, k); if (k > .05) { this.burst = Math.max(this.burst, p * .5 * this.damage); this.pull = Math.max(this.pull, p * .5 * this.damage); this.torn = Math.max(this.torn, p * .6 * this.damage); this.punch = Math.max(this.punch, p * .07); if (p > .5) this.shock(p * .5); if (this.sinceFlip > .3 && this.dice() < this.flash) { this.sinceFlip = 0; this.flip = .15 + this.flash * .7 * this.dice(); } if (this.shot && this.time - this.shot.at > mix(4, .4, this.damage)) this.next(); } }
    this.left += dt * this.speed; let n = 0; while (this.left >= STEP) {
      this.left -= STEP; if (n++ > 7) continue; this.tick++; this.time += STEP; this.sinceFlip += STEP; if (this.clean) { this.spoil(0, 0, true); this.clean = false; }
      /* how much is put back each step: little, or the marks would never build up */
      this.spoil(.0002 + .03 * (1 - this.hold) ** 4 + this.burst * .045, .0002 + this.pull * .028, false); this.burst *= .8; this.pull *= .86; this.torn *= .9; this.punch *= .88; this.flip = this.sinceFlip > .1 ? 0 : this.flip; const h = this.step(STEP); this.lay(h, false); this.ship(this.pages[0], false); this.high = h;
    }
    const marks = this.nb; this.lay(this.high || 0, true); this.ship(this.pages[2], true); gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.nb = marks; if (this.words) this.read();
    if (this.line) { const d = this.waveD, w = e.wave; for (let i = 0; i < 256; i++) d[i * 4] = 127.5 + 127 * w[i * 2]; gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.waveT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); }
    const { p, u } = this.pl, tall = this.h > this.w * 1.2; gl.viewport(0, 0, this.w, this.h); gl.useProgram(p); gl.bindVertexArray(this.flat); [this.pages[0], this.pages[2], this.textT, this.waveT].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); for (const [i, x] of ['was', 'over', 'text', 'wave'].entries()) gl.uniform1i(u[x], i); gl.uniform2f(u.res, this.W, this.H); gl.uniform2f(u.size, this.w, this.h); gl.uniform1i(u.fold, Object.keys(FOLDS).indexOf(this.fold)); gl.uniform1f(u.hit, e.hit); gl.uniform1f(u.torn, this.torn); gl.uniform1f(u.split, this.torn * .012); gl.uniform1f(u.flip, this.flip); gl.uniform1f(u.tick, this.tick); gl.uniform1f(u.punch, this.punch); gl.uniform1f(u.line, this.line ? 1 : 0); gl.uniform1f(u.words, this.words ? 1 : 0); gl.uniform3fv(u.ink, this.ink.flat()); const bw = tall ? .62 : Math.min(.4, .34 * this.h / this.w * 1.6), bh = bw * this.w / this.h * 400 / 640; gl.uniform4f(u.box, tall ? .08 : .04, tall ? .2 : .06, bw, bh); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0);
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
};
Object.assign(self.Flash, { PALETTES, MOTIONS, UNDERS, FOLDS });
}
