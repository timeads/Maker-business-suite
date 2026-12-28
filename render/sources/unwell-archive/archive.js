/* Unwell archive: a picture engine that cuts up museum pictures and moves them
   to sound.

     const a = new Archive(canvas, { seed: 7 });
     a.pictures(await Archive.load(ARCHIVE_PICTURES));   // or any pictures of your own
     a.look('collage'); a.theme('eyes'); a.palette('Night');
     each frame:  a.hear(left, right, sampleRate, seconds);  a.draw();

   `hear` takes the newest 2,048 or more stereo samples, from anywhere.
   Everything on the picture is a flat piece (`put`): a cut-out, a pattern, a
   smear of one row of a picture, a block of color or some lettering. A new look
   is one entry in LOOKS: what it starts with, and what it puts down each frame.
   No clock and no random numbers but the seed's. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, ease = t => { t = clamp(t); return t * t * (3 - 2 * t); }, fract = x => x - Math.floor(x);
const dice = seed => { let r = seed >>> 0; const f = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.pick = a => a[Math.floor(f() * a.length)]; f.in = (a, b) => a + (b - a) * f(); f.int = n => Math.floor(f() * n); f.sign = () => (f() < .5 ? -1 : 1); return f; };

/* ground, three inks, and the one that stands out most */
const PALETTES = {
  Night: ['#0b0a1c', '#ff5a62', '#20c0ff', '#2a24f0', '#f6f2ff'],
  Acid: ['#c6cde6', '#10e39a', '#ff8fd0', '#1531d2', '#14102e'],
  Signal: ['#030309', '#0c18ff', '#7fb0ff', '#22306e', '#ffffff'],
  Film: ['#060606', '#f4f4f2', '#9c9c9a', '#343434', '#ffffff'],
  Paper: ['#f0ebdd', '#e4301b', '#1f4ed8', '#c9b98f', '#12100e'],
  Poppy: ['#22040f', '#ff3b2c', '#ff9ac2', '#7b1230', '#ffe9d6'],
  Moss: ['#06140d', '#9be23a', '#f7c8dc', '#14583a', '#f3ffe2'],
  Marigold: ['#ffc21a', '#e0281a', '#7a2a86', '#ff8f1f', '#1d0a24'],
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

const N = 36, TEXT = 3, GRID = 8, FLOATS = 20, MOST = 1400;
const VS = `#version 300 es
layout(location=0) in vec4 A;layout(location=1) in vec4 B;layout(location=2) in vec4 C;layout(location=3) in vec4 D;layout(location=4) in vec4 E;
uniform vec2 uHalf;uniform float uLast,uSolid;uniform sampler2D uCells;uniform float uWide;uniform highp vec2 uFit[${N + TEXT}];uniform highp float uPx;out vec2 q;flat out float lod;flat out vec4 b,c,d,e;flat out vec2 sz;
/* a cut-out is drawn as squares, leaving out those with nothing in them; everything else is one piece */
void main(){int v=gl_VertexID%6,at=gl_VertexID/6;v=v>2?v-2:v;q=vec2(v&1,v>>1);int m=int(B.w+.5);bool cut=m==0&&E.z==0.&&C==vec4(0,0,1,1);
if(cut){float has=texelFetch(uCells,ivec2(at,int(B.y+.5)),0).r;if(has<(uSolid>0.?.9:.1)){gl_Position=vec4(2,2,2,1);return;}vec2 t=uFit[int(B.y+.5)]*uWide*uPx/A.zw;lod=max(0.,log2(max(t.x,t.y)));q=(q+vec2(at%${GRID},at/${GRID}))/float(${GRID});}else{lod=-1.;if(at>0){gl_Position=vec4(2,2,2,1);return;}}
vec2 p=(q-.5)*A.zw;float s=sin(B.x),k=cos(B.x);p=vec2(p.x*k-p.y*s,p.x*s+p.y*k)+A.xy;gl_Position=vec4(p.x/uHalf.x,-p.y/uHalf.y,1.-(abs(uLast-float(gl_InstanceID))+1.)/2048.,1);b=B;c=C;d=D;e=E;sz=A.zw;
if(uSolid>0.?B.z<1.||m==2||m==3||m==4||m==6:B.z>=1.&&m==1)gl_Position=vec4(2,2,2,1);}`;
/* mode 0 a picture, 1 a block, 2 lettering, 3 a frame, 4 a grid of lines, 5 a pattern that repeats, 6 a dot */
const FS = `#version 300 es
precision highp float;precision highp sampler2DArray;
in vec2 q;flat in float lod;flat in vec4 b,c,d,e;flat in vec2 sz;out vec4 o;uniform sampler2DArray uPics;uniform sampler2D uWave;uniform vec2 uFit[${N + TEXT}];uniform vec3 uInk[6];uniform float uPx,uSolid;
float lum(vec3 v){return dot(v,vec3(.3,.59,.11));}
void main(){int m=int(b.w+.5);vec2 p=q;vec3 lo=uInk[int(d.x+.5)],hi=uInk[int(d.y+.5)];
if(lod>=0.&&e.w==0.){vec4 s=textureLod(uPics,vec3(q*uFit[int(b.y+.5)],b.y),lod);if(uSolid>0.?s.a<.999:s.a<.002)discard;o=vec4(mix(mix(lo,hi,clamp((lum(s.rgb)-.46)*d.z+.5,0.,1.)),s.rgb,d.w),1)*s.a*b.z;return;}
if(m==1){o=vec4(lo,1)*b.z;return;}
if(m==3){vec2 g=min(q,1.-q)*sz;float k=1.-smoothstep(e.w,e.w+uPx,min(g.x,g.y));o=vec4(lo,1)*k*b.z;return;}
if(m==4){vec2 g=abs(fract(q*sz/e.w+vec2(e.x,e.y))-.5)*e.w;float k=1.-smoothstep(uPx*.6,uPx*1.6,min(g.x,g.y));o=vec4(lo,1)*k*b.z;return;}
if(m==6){float r=length(q-.5)*sz.x,k=1.-smoothstep(sz.x*.5-uPx*1.5,sz.x*.5,r);o=vec4(mix(lo,hi,step(r,sz.x*.27)),1)*k*b.z;return;}
if(e.z!=0.)p.x+=texture(uWave,vec2(p.y*.94+.03,.5)).r*e.z;
vec2 u=mix(c.xy,c.zw,p),raw=u;u.x=mix(u.x,(c.x+c.z)*.5,e.x);u.y=mix(u.y,(c.y+c.w)*.5,e.y);
vec2 f=uFit[int(b.y+.5)],gx=dFdx(raw)*f,gy=dFdy(raw)*f;if(e.x>0.){gx.x*=1.-e.x;gy.x*=1.-e.x;}if(e.y>0.){gx.y*=1.-e.y;gy.y*=1.-e.y;}
if(m==5){u=abs(fract(u*.5)*2.-1.);u=.004+u*.992;}else if(u.x<0.||u.y<0.||u.x>1.||u.y>1.||p.x<-.2||p.x>1.2)discard;
vec4 s=textureGrad(uPics,vec3(u*f,b.y),gx,gy);
if(uSolid>0.?s.a<.999:s.a<.002)discard;
if(m==2){o=vec4(lo,1)*s.a*b.z;return;}
float l=lum(s.rgb);
if(e.w>0.){vec2 t=max(abs(gx)+abs(gy),vec2(1./1024.))*1.3;float a1=lum(textureGrad(uPics,vec3(u*f+vec2(t.x,0),b.y),gx,gy).rgb),a2=lum(textureGrad(uPics,vec3(u*f+vec2(0,t.y),b.y),gx,gy).rgb);l=mix(l,clamp(length(vec2(a1-l,a2-l))*9.,0.,1.),e.w);}
l=clamp((l-.46)*d.z+.5,0.,1.);vec3 r=mix(mix(lo,hi,l),s.rgb,d.w);o=vec4(r,1)*s.a*b.z;}`;
const FLAT = `#version 300 es
out vec2 q;void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1);gl_Position=vec4(q*2.-1.,0,1);}`;
/* the whole picture once more: slices knocked sideways, a little color split, tape faults, grain */
const LAST = `#version 300 es
precision highp float;in vec2 q;out vec4 o;uniform sampler2D uPic,uWave;uniform float uT,uKnock,uTape,uSplit;uniform vec2 uSize;uniform vec3 uHi;
float h(vec2 p){uvec2 v=uvec2(ivec2(floor(p*8.)))*uvec2(1597334673u,3812015801u);uint n=(v.x^v.y)*1597334673u;n=(n^(n>>16))*2246822519u;n^=n>>13;return float(n>>8)/16777216.;}
void main(){vec2 u=q;float y=1.-q.y,tick=floor(uT*11.);
float row=floor(y*23.+h(vec2(tick,3.))*7.),r=h(vec2(row,tick));if(r>1.-uKnock*.55)u.x+=(h(vec2(row,tick+9.))-.5)*uKnock*.42;
float w=texture(uWave,vec2(.03+y*.94,.5)).r;u.x+=w*uTape*.022*smoothstep(.25,.0,abs(fract(y*.7-uT*.09)-.5))*2.;
float s=uSplit/uSize.x;vec3 c=vec3(texture(uPic,u+vec2(s,0)).r,texture(uPic,u).g,texture(uPic,u-vec2(s,0)).b);
if(uTape>0.){float ln=floor(q.y*uSize.y/3.),z=h(vec2(ln,floor(uT*15.))),x0=h(vec2(ln,floor(uT*15.)+4.)),k=step(1.-.012*uTape,z)*smoothstep(x0,x0+.003,q.x)*(1.-smoothstep(x0+.02,x0+.12*z,q.x));c=mix(c,uHi,k*.8);
float d=h(floor(q*uSize/4.)+floor(uT*12.));c=mix(c,uHi,step(1.-.0009*uTape,d)*.75);c*=1.-.09*uTape*step(.5,fract(q.y*uSize.y/6.));}
c+=(h(q*uSize+fract(uT)*61.)-.5)*(.035+.03*uTape);o=vec4(c,1);}`;

/* ---------- what it hears ---------- */
class Ear {
  constructor() { this.low = this.mid = this.high = this.level = 0; this.hit = 0; this.count = 0; this.power = 0; this.since = 9; this.quiet = 0; this.top = [.02, .01, .006]; this.was = 0; this.wave = new Float32Array(512); this.re = new Float32Array(2048); this.im = new Float32Array(2048); }
  hear(L, R, sr, dt) {
    const n = 2048, o = L.length - n, re = this.re, im = this.im; let e = 0; for (let i = 0; i < n; i++) { const x = (L[o + i] + R[o + i]) / 2; e += x * x; re[i] = x * (.5 - .5 * Math.cos((TAU * i) / n)); im[i] = 0; }
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let s = 2; s <= n; s <<= 1) { const a = -TAU / s, cr = Math.cos(a), ci = Math.sin(a); for (let i = 0; i < n; i += s) { let wr = 1, wi = 0; for (let k = 0; k < s / 2; k++) { const p = i + k, z = p + s / 2, xr = re[z] * wr - im[z] * wi, xi = re[z] * wi + im[z] * wr; re[z] = re[p] - xr; im[z] = im[p] - xi; re[p] += xr; im[p] += xi; const t = wr * cr - wi * ci; wi = wr * ci + wi * cr; wr = t; } } }
    const band = (a, b) => { let s = 0; for (let k = Math.max(1, Math.round((a * n) / sr)); k <= (b * n) / sr; k++) s += re[k] * re[k] + im[k] * im[k]; return Math.sqrt(s) / n; }, now = [band(25, 170), band(170, 1500), band(1500, 9000)];
    const v = now.map((x, i) => { this.top[i] = Math.max(x, this.top[i] * Math.exp(-dt * .12), .0015); return clamp(x / this.top[i]); }), go = (a, b) => a + (b - a) * (1 - Math.exp(-dt * (b > a ? 26 : 6)));
    this.low = go(this.low, v[0]); this.mid = go(this.mid, v[1]); this.high = go(this.high, v[2]); this.level = go(this.level, clamp(Math.sqrt(e / n) * 3.2)); this.quiet = e / n < 1e-7 ? this.quiet + dt : 0;
    const flux = v[0] * .6 + v[1] * .25 + v[2] * .35, rise = flux - this.was; this.was += (flux - this.was) * (1 - Math.exp(-dt * 14)); this.since += dt; if (rise > .16 && this.since > .11 && this.quiet === 0) { this.since = 0; this.count++; this.power = clamp(rise * 1.7); this.hit = this.power; } this.hit *= Math.exp(-dt * 7);
    const peak = Math.max(.06, ...[0, 300, 700, 1100, 1500, 1900].map(i => Math.abs(L[o + i]))); for (let i = 0; i < 512; i++) this.wave[i] = clamp(L[o + i * 4 + 1] / (peak * 1.6), -1, 1);
  }
}

/* ---------- the looks ---------- */
/* a path through four points */
const path = (p, t) => { const s = t * (p.length - 1), i = Math.min(p.length - 2, Math.floor(s)), f = s - i, a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)], g = k => .5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f ** 3), h = k => .5 * (c[k] - a[k] + 2 * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f + 3 * (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f); return [g(0), g(1), Math.atan2(h(1), h(0))]; };

/* parts of a collage: each grows in, lives a while and is swapped for another on a hit */
const PARTS = {
  /* one cut-out laid over itself a hundred times along a curve, like scales on a back */
  spine: { make(a, r) { const W = a.W, H = a.H, side = r.sign(), across = r() < .35, p = across ? [[-side * W * 1.2, r.in(-.2, .8) * H], [-side * W * .4, r.in(-.5, .5) * H], [side * W * .3, r.in(-.5, .6) * H], [side * W * 1.2, r.in(-.7, .5) * H]] : [[r.in(-.6, .6) * W, -H * 1.12], [side * W * r.in(.2, .8), -H * .4], [-side * W * r.in(.1, .7), H * .25], [side * W * r.in(0, .7), H * 1.12]]; return { p, pic: a.cut(r), n: 58 + r.int(40), size: r.in(.2, .34), way: r.sign(), inks: r.pick([[0, 1, 2, 0], [3, 4, 1, 0], [0, 2, 3, 4], [1, 4, 0, 1]]), turn: r.pick([0, Math.PI / 2, -Math.PI / 2, Math.PI]), nat: r.pick([0, 0, .25, .9]), wild: r.in(.1, .5), speed: r.in(.012, .03) }; },
    draw(a, s, g, life) { const go = fract(life * s.speed * s.way * a.speed); for (let i = 0; i < s.n; i++) { const t = (i + fract(go * s.n)) / s.n, [x, y, rot] = path(s.p, t), k = (((i - Math.floor(go * s.n)) % s.n) + s.n) % s.n, w = s.size * (.35 + .75 * Math.sin(Math.PI * clamp(t * 1.02)) ** .8) * ease(g * 1.6 - t * .6) * (1 + .22 * a.ear.low * a.react + .1 * Math.sin(k * 1.7 + a.time * 2)), sway = Math.sin(t * 9 - a.time * 1.1) * .02 * (1 + 2 * a.ear.mid * a.react), ink = k % 3 ? 0 : 2; a.put({ x: x + Math.cos(rot + 1.57) * sway, y: y + Math.sin(rot + 1.57) * sway, w, pic: s.pic, rot: rot + s.turn + s.wild * Math.sin(k * 2.4 + a.time * .7), lo: s.inks[ink], hi: s.inks[ink + 1], con: 1.7, nat: a.nat(s.nat) }); } } },
  /* one big cut-out with a ring of small ones round it */
  burst: { make(a, r) { const wide = r.in(.62, .95); return { x: r.in(-.35, .35) * a.W, y: r.in(-.55, .5) * a.H, pic: a.cut(r), ray: a.cut(r), n: 22 + r.int(22), w: wide, r: wide * r.in(.42, .56), lean: r.in(-.35, .35), spin: r.sign() * r.in(.05, .14), lo: r.pick([0, 3]), hi: r.pick([4, 1, 2]), nat: r.pick([.3, .85, 1]), rays: r.pick([[3, 2], [0, 1], [1, 4]]), size: r.in(.15, .27) }; },
    draw(a, s, g, life) { const beat = 1 + .1 * a.ear.hit * a.react; for (let i = 0; i < s.n; i++) { const t = (i / s.n) * TAU + life * s.spin * a.speed, d = s.r * ease(g * 1.3 - .2) * (1 + .12 * a.ear.low * a.react + .08 * Math.sin(i * 5 + a.time * 2)); a.put({ x: s.x + Math.cos(t) * d, y: s.y + Math.sin(t) * d, w: s.size * ease(g * 1.4 - .3), pic: s.ray, rot: t + 1.57, lo: s.rays[i & 1], hi: s.rays[1 - (i & 1)], con: 1.6, nat: a.nat(0) }); } a.put({ x: s.x, y: s.y, fit: s.w * ease(g) * beat, pic: s.pic, rot: s.lean + .05 * Math.sin(a.time * .8), lo: s.lo, hi: s.hi, con: 1.4, nat: a.nat(s.nat) }); a.title(s.pic); } },
  /* columns that scroll, each thing in them winking on its own */
  column: { make(a, r) { const n = 1 + r.int(3); return { x: r.sign() * r.in(.45, .95) * a.W, n, gap: r.in(.13, .2), pics: Array.from({ length: 7 }, () => a.cut(r)), way: r.sign() * r.in(.03, .08), lo: r.pick([0, 3, 4]), hi: r.pick([4, 1, 2]), nat: r.pick([0, .6, 1]), off: r.int(99) }; },
    draw(a, s, g, life) { const rows = Math.ceil((a.H * 2) / s.gap) + 2, go = life * s.way * a.speed + 50 * s.gap; for (let c = 0; c < s.n; c++) for (let j = 0; j < rows; j++) { const k = j - Math.floor(go / s.gap), seed = fract(Math.sin(k * 12.9 + c * 78.2 + s.off) * 43758.5), wink = clamp(Math.abs(((a.time * .45 + seed * 7) % 2.6) - .13) / .13), y = -a.H - s.gap + j * s.gap + (go % s.gap), pic = s.pics[Math.floor(seed * 7)], b = s.gap * .92 * ease(g * 2 - j / rows); a.put({ x: s.x + (c - (s.n - 1) / 2) * s.gap, y, fit: b * (1 + .25 * a.ear.hit * a.react * (seed > .6)), squash: .12 + .88 * wink, pic, lo: s.lo === s.hi ? 0 : s.lo, hi: s.hi, con: 1.5, nat: a.nat(s.nat) }); } } },
  /* a string of beads */
  beads: { make(a, r) { const p = Array.from({ length: 5 }, (_, i) => [r.in(-1.1, 1.1) * a.W, mix(-1.05, 1.05, i / 4) * a.H * r.in(.7, 1)]); return { p, n: 34 + r.int(40), size: r.in(.045, .085), dots: r() < .5, pic: a.cut(r), speed: r.sign() * r.in(.01, .03), lo: r.pick([0, 3]) }; },
    draw(a, s, g, life) { for (let i = 0; i < s.n; i++) { const t = fract(i / s.n + life * s.speed * a.speed), [x, y, rot] = path(s.p, t), k = 1 + (i % 3), w = s.size * ease(g * 2 - t) * (1 + .5 * a.ear.high * a.react * (i % 4 === 0)); if (s.dots) a.put({ x, y, w, h: w, mode: 6, lo: k, hi: (k + (a.ear.count >> 1)) % 5 }); else a.put({ x, y, fit: w * 1.35, pic: s.pic, rot, lo: s.lo, hi: k, con: 1.6, nat: a.nat(.3) }); } } },
  /* a framed box of things in rows */
  box: { make(a, r) { const c = 2 + r.int(3), n = 2 + r.int(4), u = r.in(.1, .15); return { x: r.in(-.75, .75) * a.W, y: r.in(-.85, .55) * a.H, c, n, u, pic: a.cut(r), bg: r.pick([0, 4, 3, 1]), rot: r.in(-.06, .06), inks: r.pick([[1, 2, 3], [2, 4, 1], [3, 1, 2]]) }; },
    draw(a, s, g) { const w = s.c * s.u * 1.12, h = s.n * s.u * 1.12, o = ease(g * 1.5); a.put({ x: s.x, y: s.y, w: w * o, h, mode: 1, lo: s.bg, rot: s.rot }); a.put({ x: s.x, y: s.y, w: w * o, h, mode: 3, lo: s.bg === 4 ? 0 : 4, edge: .003, rot: s.rot }); for (let i = 0; i < s.c * s.n; i++) { const cx = ((i % s.c) - (s.c - 1) / 2) * s.u * 1.05, cy = (Math.floor(i / s.c) - (s.n - 1) / 2) * s.u * 1.05, hi = s.inks[(i + a.ear.count) % 3]; a.put({ x: s.x + cx, y: s.y + cy, fit: s.u * .86 * ease(g * 3 - 1 - i * .06), pic: s.pic, lo: s.bg === hi ? 4 : s.bg, hi, con: 1.7, nat: a.nat(.15), rot: a.time * .3 * (i & 1 ? 1 : -1) }); } } },
  /* a torn strip of cloth or paper, sometimes smeared to threads */
  strip: { make(a, r) { const tall = r() < .55; return { x: r.in(-.9, .9) * a.W, y: r.in(-.9, .9) * a.H, w: tall ? r.in(.12, .4) : r.in(.7, 1.6), h: tall ? r.in(.7, 1.8) : r.in(.1, .34), pic: a.pat(r), rot: r.in(-.25, .25), rep: r.in(.5, 1.3), smear: r() < .45, tall, nat: r.pick([0, .5, 1]), lo: r.pick([0, 3, 4]), hi: r.pick([1, 2, 4]), drift: r.in(-.03, .03) }; },
    draw(a, s, g, life) { const k = ease(g), w = s.tall ? s.w : s.w * k, h = s.tall ? s.h * k : s.h, m = life * s.drift * a.speed, cw = s.rep * (s.w / a.ar(s.pic)); a.put({ x: s.x, y: s.y, w, h, pic: s.pic, mode: 5, rot: s.rot, crop: [m, m, m + cw, m + s.rep * s.h], fv: s.smear && s.tall ? 1 : 0, fu: s.smear && !s.tall ? 1 : 0, push: .1 * a.ear.mid * a.react, lo: s.lo === s.hi ? 0 : s.lo, hi: s.hi, con: 1.5, nat: a.nat(s.nat) }); } },
};

const LOOKS = {
  collage: { name: 'Collage', about: 'Dense layers of cut-outs that keep growing and being swapped', sounds: ['room', 'swarm'], palette: 'Night',
    start(a, r) { const kinds = ['strip', 'strip', 'column', 'beads', 'spine', 'box', 'burst', 'spine', 'beads', 'box']; this.new = (i, born) => { const kind = kinds[i]; return { kind, born, dies: 1e9, s: PARTS[kind].make(a, r) }; }; return { ground: a.pat(r), slots: kinds.map((_, i) => [this.new(i, a.time - 1.2 + i * .13)]), last: a.time, turn: r.int(10), seen: a.ear.count, tilt: r.in(-.3, .3), r }; },
    draw(a, st) { const m = a.time * .012 * a.speed; a.put({ x: 0, y: 0, w: a.W * 2, h: a.H * 2, pic: st.ground, mode: 5, crop: [m, m, m + (a.W * 1.3) / a.ar(st.ground), m + a.H * 1.3], lo: 0, hi: 3, con: 1.3, nat: 0, alpha: .42 }); a.put({ x: 0, y: 0, w: a.W * 2, h: a.H * 2, mode: 4, lo: 3, edge: .062, fu: a.time * .02, alpha: .55 });
      const due = a.time - st.last; if ((a.ear.count !== st.seen && due > .62 / a.speed) || due > 2.2 / a.speed) { st.last = a.time; const i = (st.turn = (st.turn + 3) % st.slots.length), q = st.slots[i], old = q[q.length - 1]; old.dies = a.time; q.push(this.new(i, a.time)); if (q.length > 2) q.shift(); } st.seen = a.ear.count;
      const many = a.dense; st.slots.forEach((q, i) => { if (i / st.slots.length >= many && i !== 6) return; for (const p of q) { const g = Math.min((a.time - p.born) / .8, p.dies > 1e8 ? 1 : 1 - (a.time - p.dies) / .6); if (g > 0) PARTS[p.kind].draw(a, p.s, clamp(g), a.time - p.born + 3); } }); } },

  signal: { name: 'Signal', about: 'Pictures inside pictures, pulled out into threads of color', sounds: ['rumble', 'static'], palette: 'Signal',
    start(a, r) { const st = { r, from: [], to: [], at: a.time - 9, seen: a.ear.count, pics: [], n: 0 }; this.next(a, st); st.from = st.to; return st; },
    next(a, st) { const r = st.r, W = a.W, H = a.H, big = a.any(r), cut = a.cut(r), other = a.any(r), row = r.in(.25, .75), g = v => Math.round(v * 8) / 8; st.from = st.to; st.at = a.time; st.n++; a.title(cut);
      const shape = [[g(r.in(-.4, .4)) * W, g(r.in(-.45, .3)) * H, W * r.pick([1, 1.25, 1.5]), H * r.pick([.5, .75, 1])], [g(r.in(-.7, .7)) * W, g(r.in(-.7, .7)) * H, W * r.pick([.5, .75, 1.5]), H * r.pick([.25, .375])], [r.sign() * W * .75, 0, W * r.pick([.25, .5]), H * 2]];
      st.to = [
        { x: 0, y: 0, w: W * 2, h: H * 2, pic: big, z: r.in(.25, .6), row, v: 1, lo: 0, hi: 3, con: 1.9, push: .03 },
        { x: shape[2][0], y: 0, w: shape[2][2], h: shape[2][3], pic: other, z: .5, row: r(), v: 1, lo: 0, hi: r.pick([2, 1]), con: 2.6, push: .12 },
        { x: shape[1][0], y: shape[1][1], w: shape[1][2], h: shape[1][3], pic: big, z: .7, row: 1 - row, v: r.pick([0, 2]), lo: 0, hi: r.pick([1, 2]), con: 2.2, push: .1, line: 1 },
        { x: shape[0][0], y: shape[0][1], w: shape[0][2], h: shape[0][3], pic: other, z: .85, row: .5, v: 0, lo: 0, hi: r.pick([1, 4, 2]), con: 1.7, push: .06, line: 1, edge: r() < .4 ? 1 : 0 },
      ]; st.cut = { pic: cut, x: shape[0][0], y: shape[0][1], size: Math.min(shape[0][2] * 1.15, 1.05), lo: r.pick([0, 0, 3]), hi: r.pick([4, 4, 2]), drip: r() < .75, side: r.sign(), nat: r.pick([0, 0, .8]) }; },
    draw(a, st) { const e = a.ear, due = a.time - st.at; if ((e.count !== st.seen && due > 1.55 / a.speed && e.power > .3) || due > 3.4 / a.speed) { this.next(a, st); a.knock = .8; } st.seen = e.count; const t = ease((a.time - st.at) / .42);
      st.to.forEach((p, i) => { const o = st.from[i] || p, m = k => mix(o[k], p[k], t), w = m('w'), h = m('h'); for (const [q, al] of t < 1 ? [[o, 1], [p, t]] : [[p, 1]]) { const pan = a.time * .025 * (i & 1 ? -1 : 1) * a.speed, ar = a.ar(q.pic), cw = q.z, ch = Math.min(1.6, (cw * ar * h) / w), cx = q.row + pan, cy = q.row + pan * .5 + .05 * e.low * a.react * (q.v ? 1 : 0); a.put({ x: m('x'), y: m('y'), w, h, pic: q.pic, mode: 5, crop: [cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2], fv: q.v === 1 ? 1 : 0, fu: q.v === 2 ? 1 : 0, push: q.push * (.3 + e.mid) * a.react, lo: q.lo, hi: q.hi, con: q.con, edge: q.edge || 0, nat: a.nat(0), alpha: al }); } if (p.line) a.put({ x: m('x'), y: m('y'), w, h, mode: 3, lo: 2, edge: .002, alpha: .8 }); });
      const c = st.cut, s = c.size * (1 + .05 * e.hit * a.react), ar = a.ar(c.pic), w = ar > 1 ? s : s * ar, h = w / ar, g = ease((a.time - st.at) / .3), y = c.y + .02 * Math.sin(a.time * .9);
      if (c.drip) { const len = a.H * 2, cx = c.x; a.put({ x: cx, y: y + len / 2, w, h: len, pic: c.pic, crop: [0, .5, 1, .5001], fv: 1, push: .05 * e.mid * a.react, lo: c.lo, hi: 1, con: 2.2, nat: a.nat(c.nat), alpha: g * .95 }); }
      a.put({ x: c.x, y, w, h, pic: c.pic, push: .05 * e.mid * a.react, lo: c.lo, hi: c.hi, con: 1.7, nat: a.nat(c.nat), alpha: g }); a.put({ x: c.x - c.side * w * .32, y: y - h * .34, w: w * .42, h: h * .3, pic: c.pic, crop: [.3, .3, .62, .3 + .32 * .72], lo: 0, hi: 1, con: 2, edge: 1, alpha: g }); } },

  tape: { name: 'Tape', about: 'One picture at a time in two colors, with worn tape, big numbers and the museum card', sounds: ['ticks', 'reel'], palette: 'Film',
    start(a, r) { const st = { r, at: -9, seen: 0, n: r.int(5) }; this.next(a, st); return st; },
    next(a, st) { const r = st.r, order = ['hero', 'card', 'close', 'hero', 'many']; st.at = a.time; st.kind = order[st.n++ % order.length]; st.quiet = st.kind === 'card'; st.pic = a.cut(r); st.two = a.cut(r); st.pat = a.pat(r); st.x = r.in(-.16, .16) * a.W; st.y = r.in(-.2, .02) * a.H; st.side = r.sign(); st.cx = r.in(.32, .62); st.cy = r.in(.3, .6); st.flip = r() < .3; a.title(st.pic); a.card(st.pic); },
    draw(a, st) { const e = a.ear, t = a.time - st.at, W = a.W, H = a.H; if ((e.count !== st.seen && t > 1.9 / a.speed && e.power > .3) || t > 3.3 / a.speed) { this.next(a, st); a.knock = 1; return this.draw(a, st); } st.seen = e.count; const zoom = 1 + .05 * t, push = (.02 + .1 * e.mid + .16 * e.hit) * a.react * .4, on = k => (a.light ? { lo: k, hi: 0 } : { lo: 0, hi: k }), ink = { con: 1.75, push, nat: a.nat(0), ...on(4) };
      if (st.kind === 'hero') { const ar = a.ar(st.pic), w = Math.min(W * 1.9, H * 1.5 * ar) * zoom, up = 1 / ar; a.put({ x: st.x, y: st.y, w, h: w * up, pic: st.pic, ...ink, rot: .02 * st.side * t }); a.put({ x: st.x, y: st.y + (w * up) * .5 + H * .2, w, h: H * .4, pic: st.pic, crop: [0, .93, 1, .9301], fv: 1, ...ink, ...on(3) }); }
      if (st.kind === 'close') { const z = .42 / zoom, ar = a.ar(st.pic), cw = z, ch = (z * ar * H) / W; a.put({ x: 0, y: 0, w: W * 2, h: H * 2, pic: st.pic, crop: [st.cx - cw / 2, st.cy - ch / 2, st.cx + cw / 2, st.cy + ch / 2], ...ink, ...on(2), con: 2.1 }); a.put({ x: st.side * W * .5, y: -H * .1, w: W * .62, h: W * .62, mode: 1, lo: 0 }); a.put({ x: st.side * W * .5, y: -H * .1, fit: W * .56, pic: st.pic, ...ink }); a.put({ x: st.side * W * .5, y: -H * .1, w: W * .62, h: W * .62, mode: 3, lo: 4, edge: .003 }); }
      if (st.kind === 'many') { for (let i = 0; i < 15; i++) { const k = (i * 7 + st.n * 3) % 15, x = ((i % 3) - 1) * W * .66, y = (Math.floor(i / 3) - 2) * H * .4, lit = k < 3 + ((a.ear.count + i) % 4); a.put({ x, y, fit: W * .6, pic: i & 1 ? st.pic : st.two, ...ink, ...on(lit ? 4 : 3), con: lit ? 1.75 : 1.1 }); } }
      if (st.kind === 'card') { const w = W * 1.44, h = w * .5, g = ease(t / .18), y = -H * .1; a.put({ x: 0, y: 0, w: W * 2, h: H * 2, pic: st.pat, mode: 5, crop: [0, t * .02, .6, .6 * a.ar(st.pat) * H / W + t * .02], fv: 1, ...ink, ...on(3), con: 1.2 }); a.put({ x: 0, y, w: w * g, h, mode: 1, lo: 4 }); a.put({ x: 0, y, w: w * g, h, pic: a.CARD, mode: 2, lo: 0, crop: [0, 0, 1, 1] }); a.put({ x: 0, y: y - h * .5 - W * .36, w: w, h: w * .34, pic: a.BIG, mode: 2, lo: 4, crop: [0, 0, 1, 1] }); a.put({ x: st.side * W * .4, y: y + h * .5 + W * .34, fit: W * .58, pic: st.pic, ...ink }); }
      if (st.kind !== 'card') a.put({ x: -W * .22 * st.side, y: st.kind === 'close' ? H * .2 : -H * .78, w: W * 1.3, h: W * 1.3 * .34, pic: a.BIG, mode: 2, lo: 4, crop: [0, 0, 1, 1], push: push * .4, alpha: ease((t - .5) / .15) * (st.kind === 'many' ? 0 : 1) }); } },
};

self.Archive = class Archive {
  constructor(canvas, { seed = 1, size = 900, keep = false } = {}) {
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: keep, powerPreference: 'high-performance' })); if (!gl) throw Error('no WebGL 2');
    this.canvas = canvas; this.LS = Math.min(size, gl.getParameter(gl.MAX_TEXTURE_SIZE)); this.time = 0; this.ear = new Ear(); this.react = 1; this.speed = 1; this.dense = 1; this.natural = .5; this.tape = .35; this.knock = 0; this.words = true; this.at = -.36; this.seed = seed; this.rnd = dice(seed); this.pics = []; this.CARD = N; this.BIG = N + 1; this.LINE = N + 2;
    const make = (a, b) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, a], [gl.FRAGMENT_SHADER, b]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--; ) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
    this.main = make(VS, FS); this.last = make(FLAT, LAST); this.none = gl.createVertexArray(); this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, MOST * FLOATS * 4, gl.DYNAMIC_DRAW); for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FLOATS * 4, i * 16); gl.vertexAttribDivisor(i, 1); } this.data = new Float32Array(MOST * FLOATS); this.back = new Float32Array(MOST * FLOATS);
    this.fit = new Float32Array((N + TEXT) * 2).fill(1); this.arr = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(this.LS)) + 1, gl.RGBA8, this.LS, this.LS, N + TEXT); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.wave = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.wave); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 512, 1, 0, gl.RED, gl.FLOAT, this.ear.wave); this.near(gl.LINEAR); this.mid = gl.createTexture(); this.cells = gl.createTexture(); this.deep = gl.createRenderbuffer(); this.fbo = gl.createFramebuffer(); this.sheet = document.createElement('canvas'); this.pen = this.sheet.getContext('2d', { willReadFrequently: true });
    this.palette('Night'); this.resize(canvas.width, canvas.height);
  }
  near(f) { const gl = this.gl; for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); }
  /* `inner`: how wide the pictures are drawn before the last pass brings them up to size */
  resize(w, h, inner = w) { const gl = this.gl; if (this.w === w && this.h === h) return; this.w = this.canvas.width = w; this.h = this.canvas.height = h; const iw = (this.iw = Math.min(w, inner)), ih = (this.ih = Math.round((h * iw) / w)); gl.bindTexture(gl.TEXTURE_2D, this.mid); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, iw, ih, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); this.near(gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mid, 0); gl.bindRenderbuffer(gl.RENDERBUFFER, this.deep); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, iw, ih); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.deep); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    /* half the picture's width and height, in units the looks are laid out in */
    const u = Math.min(w, h * .8); this.W = w / u / 2; this.H = h / u / 2; if (this.name) this.again(); }
  palette(name) { this.inks = PALETTES[name] || (Array.isArray(name) ? name : PALETTES.Night); this.ink = new Float32Array([...this.inks, this.inks[0]].flatMap(hex)); const [x, y, z] = hex(this.inks[0]); this.light = x * .3 + y * .59 + z * .11 > .5; }

  /* ---------- pictures ---------- */
  /** `pics`: { image, kind: 'cut' | 'pattern' | 'whole', title, by, date, no, museum } */
  pictures(pics) { const gl = this.gl; this.pics = pics.slice(0, N); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); this.pics.forEach((p, i) => { const k = Math.min(1, this.LS / Math.max(p.image.width, p.image.height)), w = Math.max(1, Math.round(p.image.width * k)), h = Math.max(1, Math.round(p.image.height * k)); p.ar = p.image.width / p.image.height; let src = p.image; if (k < 1) { src = document.createElement('canvas'); src.width = w; src.height = h; const g = src.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(p.image, 0, 0, w, h); } gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, src); this.fit[i * 2] = w / this.LS; this.fit[i * 2 + 1] = h / this.LS; }); this.squares(); this.said = null; this.stale = true; const of = k => this.pics.flatMap((p, i) => (p.kind === k ? [i] : [])); this.cuts = of('cut'); this.pats = of('pattern'); this.wholes = [...of('whole'), ...this.pats]; const all = this.pics.map((_, i) => i); for (const k of ['cuts', 'pats', 'wholes']) if (!this[k].length) this[k] = all; this.bag = []; if (this.name) this.again(); }
  /* which squares of each picture have something in them, and which have something solid; a little over the edge counts, since small ones are blurred */
  squares() { const gl = this.gl, S = 128, over = 6, c = document.createElement('canvas'), out = new Uint8Array(GRID * GRID * N); c.width = c.height = S; const g = c.getContext('2d', { willReadFrequently: true }); this.pics.forEach((p, i) => { g.clearRect(0, 0, S, S); g.drawImage(p.image, 0, 0, S, S); const d = g.getImageData(0, 0, S, S).data, cell = S / GRID; for (let j = 0; j < GRID * GRID; j++) { const x0 = (j % GRID) * cell, y0 = Math.floor(j / GRID) * cell; let most = 0; for (let y = Math.max(0, y0 - over); y < Math.min(S, y0 + cell + over); y++) for (let x = Math.max(0, x0 - over); x < Math.min(S, x0 + cell + over); x++) most = Math.max(most, d[(y * S + x) * 4 + 3]); out[i * GRID * GRID + j] = most > 250 ? 255 : most > 1 ? 128 : 0; } });
    gl.bindTexture(gl.TEXTURE_2D, this.cells); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, GRID * GRID, N, 0, gl.RED, gl.UNSIGNED_BYTE, out); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); this.near(gl.NEAREST); }
  ar(i) { return i >= N ? 1 : this.pics[i]?.ar || 1; }
  /* every picture once before any comes round again */
  cut(r) { if (!this.bag.length) { this.bag = [...this.cuts]; for (let i = this.bag.length; i-- > 1; ) { const j = r.int(i + 1); [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]]; } } return this.bag.pop(); }
  pat(r) { return r.pick(this.pats); }
  any(r) { return r() < .5 ? r.pick(this.wholes) : r.pick(this.cuts); }
  nat(x) { return clamp(x + (this.natural - .5) * 2); }

  /* ---------- lettering: only what the museum's record says ---------- */
  title(i) { this.now = this.pics[i]; }
  letter(layer, w, h, draw) { const gl = this.gl, c = this.sheet, k = this.LS / 1024; c.width = Math.round(w * k); c.height = Math.round(h * k); const g = this.pen; g.scale(k, k); g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; draw(g); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, c.width, c.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, c); this.fit[layer * 2] = c.width / this.LS; this.fit[layer * 2 + 1] = c.height / this.LS; this.stale = true; }
  card(i) { const p = this.pics[i], d = p.date || '', plain = /\b(1\d{3}|20\d\d)\b/.exec(d), cent = /\b\d+(st|nd|rd|th)(?= century)/.exec(d), year = plain ? plain[0] + (/BCE/.test(d) ? ' BCE' : '') : cent ? cent[0] + ' c.' : '';
    this.letter(this.CARD, 1024, 512, g => { const lines = []; const size = 66, wide = 964; g.font = size + 'px VT323,monospace'; for (const t of [p.title, p.by, p.date, p.no && `No. ${p.no}`, p.museum].filter(Boolean)) { let l = ''; for (const w of t.toUpperCase().split(' ')) { if (l && g.measureText(l + ' ' + w).width > wide) { lines.push(l); l = w; } else l = l ? l + ' ' + w : w; } lines.push(l); } const show = lines.slice(0, 7), gap = Math.min(84, 432 / show.length); show.forEach((l, j) => g.fillText(l, 32, 78 + j * gap, wide)); });
    this.letter(this.BIG, 1024, 348, g => { g.font = '700 400px "Familjen Grotesk","Liberation Sans",sans-serif'; g.letterSpacing = '-14px'; const wide = g.measureText(year).width; if (wide > 1000) g.font = `700 ${(400 * 1000) / wide}px "Familjen Grotesk","Liberation Sans",sans-serif`; g.fillText(year, 0, 316); g.letterSpacing = '0px'; }); }
  caption() { const p = this.now; if (!p) return; const key = p.title + p.no; if (key !== this.said) { this.said = key; this.letter(this.LINE, 1024, 170, g => { g.font = '600 46px "Familjen Grotesk","Liberation Sans",sans-serif'; const cut = (t, w) => { if (g.measureText(t).width <= w) return t; while (t && g.measureText(t + '…').width > w) t = t.slice(0, -1); return t.trimEnd() + '…'; }; g.fillText(cut(p.title || 'Your picture', 960), 30, 72); g.font = '500 31px "Familjen Grotesk","Liberation Sans",sans-serif'; g.fillText(cut([p.by, p.date, p.museum].filter(Boolean).join(', '), 960), 30, 126); }); }
    const w = Math.min(this.W * 1.7, .92), h = (w * 170) / 1024, x = this.W > .55 ? -this.W + w / 2 + .05 : 0, y = this.at < 0 ? this.H * (1 + this.at) * 1 : this.H - this.at - h / 2; this.put({ x, y, w, h, mode: 1, lo: 0 }); this.put({ x, y, w, h, pic: this.LINE, mode: 2, lo: 4, crop: [0, 0, 1, 1] }); }

  /* ---------- a frame ---------- */
  /** what a tap does: the same as a loud hit */
  bump() { this.ear.count++; this.ear.power = this.ear.hit = 1; }
  look(name) { this.name = LOOKS[name] ? name : 'collage'; this.again(); }
  again(seed) { if (seed) { this.seed = seed; this.rnd = dice(seed); this.bag = []; } if (this.pics.length) this.state = LOOKS[this.name].start(this, dice(1 + Math.floor(this.rnd() * 1e9))); }
  hear(L, R, sr, dt) { this.time += dt; this.ear.hear(L, R, sr, dt); this.knock *= Math.exp(-dt * 6.5); }
  put({ x = 0, y = 0, w = 0, h = 0, fit = 0, squash = 1, rot = 0, pic = 0, alpha = 1, mode = 0, crop, lo = 0, hi = 4, con = 1, nat = 0, fu = 0, fv = 0, push = 0, edge = 0 }) { if (this.count >= MOST || alpha <= 0) return; if (!mode && !crop) { const a = this.ar(pic); if (fit) { w = a > 1 ? fit : fit * a; h = w / a; } else if (!h) h = w / a; h *= squash; } if (w <= 0 || h <= 0) return; const c = crop || [0, 0, 1, 1]; this.data.set([x, y, w, h, rot, pic, alpha, mode, c[0], c[1], c[2], c[3], lo, hi, con, nat, fu, fv, push, edge], this.count++ * FLOATS); }
  draw() {
    if (!this.pics.length) return; const gl = this.gl, m = this.main, l = this.last; this.count = 0; LOOKS[this.name].draw(this, this.state); if (this.words && !this.state.quiet) this.caption();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr); if (this.stale) { gl.generateMipmap(gl.TEXTURE_2D_ARRAY); this.stale = false; } gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.cells); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.wave); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 1, gl.RED, gl.FLOAT, this.ear.wave);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.iw, this.ih); gl.clearColor(...this.ink.subarray(0, 3), 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(m.p); gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1i(m.u.uPics, 0); gl.uniform1i(m.u.uWave, 1); gl.uniform1i(m.u.uCells, 2); gl.uniform1f(m.u.uWide, this.LS); gl.uniform2fv(m.u.uFit, this.fit); gl.uniform3fv(m.u.uInk, this.ink); gl.uniform2f(m.u.uHalf, this.W, this.H); gl.uniform1f(m.u.uPx, (this.W * 2) / this.iw);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); const n = this.count, size = n * FLOATS;
    /* Pieces lie many deep. The top ones go down first, solid parts only, so what they hide is never worked out; then the soft edges, from the back, where they show. */
    for (let i = 0; i < n; i++) this.back.set(this.data.subarray(i * FLOATS, (i + 1) * FLOATS), (n - 1 - i) * FLOATS);
    gl.disable(gl.BLEND); gl.uniform1f(m.u.uSolid, 1); gl.uniform1f(m.u.uLast, n - 1); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.back, 0, size); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6 * GRID * GRID, n);
    gl.enable(gl.BLEND); gl.depthMask(false); gl.uniform1f(m.u.uSolid, 0); gl.uniform1f(m.u.uLast, 0); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, size); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6 * GRID * GRID, n); gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h); gl.disable(gl.BLEND); gl.useProgram(l.p); gl.bindVertexArray(this.none); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.mid); gl.uniform1i(l.u.uPic, 0); gl.uniform1i(l.u.uWave, 1); const tape = this.tape * (this.name === 'tape' ? 2 : this.name === 'signal' ? .8 : .12); gl.uniform1f(l.u.uT, this.time % 97); gl.uniform1f(l.u.uKnock, clamp(this.knock * (.35 + this.tape))); gl.uniform1f(l.u.uTape, tape); gl.uniform1f(l.u.uSplit, (this.w / 1080) * (this.name === 'tape' ? 0 : 1.5 + 6 * this.ear.hit * this.tape)); gl.uniform2f(l.u.uSize, this.w, this.h); gl.uniform3fv(l.u.uHi, this.ink.subarray(12, 15)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.activeTexture(gl.TEXTURE0);
  }
};

/* a file beside the page, whether the page came from a server or a disk */
const bytes = url => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'blob'; x.onload = () => (x.response?.size ? ok(x.response) : no(Error('no ' + url))); x.onerror = () => no(Error('no ' + url)); x.send(); });
/* and where a page may not read files, it can still show pictures */
const shown = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error('no ' + url)); i.src = url; }), picture = url => bytes(url).catch(() => shown(url)).then(x => createImageBitmap(x, { premultiplyAlpha: 'none' }));
const kept = new Map();
Archive.load = list => Promise.all(list.map(async p => { if (!kept.has(p.id)) kept.set(p.id, picture(`pictures/${p.id}.webp`)); try { return { ...p, image: await kept.get(p.id) }; } catch (e) { kept.delete(p.id); throw e; } }));

/* Somebody's own picture. One plain color all round it is taken away, so it can be used as a cut-out. */
Archive.own = async (file, title) => {
  const bmp = await createImageBitmap(file), k = Math.min(1, 900 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'), w = (c.width = Math.max(1, Math.round(bmp.width * k))), h = (c.height = Math.max(1, Math.round(bmp.height * k))), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); const im = g.getImageData(0, 0, w, h), d = im.data, n = w * h; let clear = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 200) clear++;
  const rim = []; for (let x = 0; x < w; x++) rim.push(x, (h - 1) * w + x); for (let y = 0; y < h; y++) rim.push(y * w, y * w + w - 1); const mid = [0, 1, 2].map(j => rim.map(i => d[i * 4 + j]).sort((a, b) => a - b)[rim.length >> 1]), off = i => Math.abs(d[i * 4] - mid[0]) + Math.abs(d[i * 4 + 1] - mid[1]) + Math.abs(d[i * 4 + 2] - mid[2]), plain = rim.filter(i => off(i) < 66).length / rim.length > .86; let kind = clear > n * .04 ? 'cut' : 'whole';
  if (kind === 'whole' && plain) { const gone = new Uint8Array(n), todo = rim.filter(i => off(i) < 66); for (const i of todo) gone[i] = 1; while (todo.length) { const i = todo.pop(), x = i % w; for (const j of [x && i - 1, x < w - 1 && i + 1, i - w, i + w]) if (j > 0 && j < n && !gone[j] && off(j) < 66) { gone[j] = 1; todo.push(j); } } let kept = 0; for (let i = 0; i < n; i++) if (!gone[i]) kept++; if (kept > n * .02 && kept < n * .92) { kind = 'cut'; let x0 = w, x1 = 0, y0 = h, y1 = 0; for (let i = 0; i < n; i++) if (gone[i]) d[i * 4 + 3] = 0; else { const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } g.putImageData(im, 0, 0); const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(c, -x0, -y0); return { kind, title, image: o }; } }
  return { kind, title, image: c };
};
Archive.PALETTES = PALETTES; Archive.LOOKS = LOOKS; Archive.MOST = N;
Archive.THEMES = { eyes: 'Eyes', flowers: 'Wildflowers', wings: 'Wings', hands: 'Hands', instruments: 'Instruments', keepsakes: 'Buttons and fans' };
/* what one theme uses: its own cut-outs, and the patterns and whole pictures all of them share */
Archive.of = (list, theme) => list.filter(p => p.kind !== 'cut' || p.theme === theme || (theme === 'hands' && ['eye-04', 'eye-00', 'eye-25'].includes(p.id)));
}
