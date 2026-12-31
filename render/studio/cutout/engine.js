/* Unwell cutout: one thing on a sheet of paper. It stays where it is, and on the
   beat it is printed, painted, torn, stitched or scribbled on another way, with a
   few marks and scraps put down around it. Moves in twelfths of a second, as if
   every picture had been made by hand.

     const c = new Cutout(canvas, { seed: 7 });
     c.cast({ heroes, fills, bits });         // see stage.js: pictures as { image, w, h, cols, n, run, fps, levels, cut }
     each frame:  c.hear(left, right, sampleRate, seconds);  c.draw();

   A treatment is up to three layers on the subject, each a way of moving its dots
   (MOVE) or coloring them (COLOR), inside a region (REGION), and a list of things to
   put behind and in front of it. A new one is one entry in RECIPES.
   No clock and no random numbers but the seed's. It never changes more than
   three times a second, whatever the sound does. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const dice = seed => { let r = seed >>> 0; const f = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.pick = a => a[Math.floor(f() * a.length)]; f.in = (a, b) => a + (b - a) * f(); f.sign = () => (f() < .5 ? -1 : 1); f.odds = p => f() < p; return f; };
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255), lum = c => c[0] * .3 + c[1] * .59 + c[2] * .11;

/* the paper, four inks, and what lines are drawn with */
const PALETTES = {
  Studio: ['#fbf9f4', '#f2502f', '#2c6bd8', '#ffd23f', '#78c4b4', '#17141f'],
  Zine: ['#f4efe2', '#ff4f8b', '#1746c9', '#f5e04a', '#22b07d', '#141217'],
  Newsprint: ['#ece5d3', '#c93a24', '#3b5f7d', '#d9b25a', '#8a9a7b', '#1a1714'],
  Riso: ['#f7f3ea', '#ff5c4d', '#0f7ac0', '#ffb511', '#7a5cff', '#1c1830'],
  Beach: ['#fdf6ea', '#ff7a45', '#1fa3c4', '#ffe08a', '#f39bb5', '#22303c'],
  Grape: ['#f6f1f7', '#8b3fd1', '#ef4d7f', '#ffc44d', '#4bb3c9', '#1d1230'],
  Kraft: ['#d9b98c', '#b8321f', '#1f4b6e', '#f3dfae', '#4f7d5a', '#20140c'],
  Garden: ['#f7f6ea', '#2f8f4e', '#f0653a', '#f7cf45', '#e79ac3', '#14231a'],
  'One ink': ['#faf8f3', '#1c1c1c', '#6b6b6b', '#d2cfc7', '#9c9991', '#0c0c0c'],
  Chalkboard: ['#1c2826', '#ff7d5c', '#5cc3ff', '#ffe16b', '#8fe3b4', '#f7f4ea'],
  Midnight: ['#12101f', '#ff4f6d', '#3f7bff', '#ffd166', '#38d6b5', '#f6f2ff'],
};
const REGION = { all: 0, half: 1, blots: 2, slabs: 3, oval: 4, blocks: 5, rays: 6, band: 7 }, MOVE = { slip: 1, melt: 2, coarse: 3, echo: 4, flip: 5, knit: 6 }, COLOR = { duo: 10, post: 11, print: 12, fill: 13, paint: 14, negative: 15, dots: 16, hatch: 17, crack: 18, burn: 19, other: 20, stitch: 21, bright: 22 };

const NOISE = `
uint mixup(uint n){n=(n^(n>>16))*2246822519u;n^=n>>13;n*=3266489917u;return n^(n>>16);}
float hash(vec2 p){ivec2 i=ivec2(floor(p));return float(mixup(uint(i.x)*1597334677u^uint(i.y)*3812015801u)>>8)/16777216.;}
float noise(vec2 x){vec2 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float cloud(vec2 p){return noise(p)*.55+noise(p*2.1+7.)*.28+noise(p*4.3+3.)*.17;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
/* paper has a tooth: ink never lies quite evenly on it */
float tooth(vec2 p){return .972+.022*noise(p*170.)+.024*noise(p*61.);}`;
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;in vec2 p;out vec4 o;uniform float uPx;uniform vec3 uInk[6],uDark,uLight;`;
/* p: where on the sheet, -1 to 1 along the short side, downward */
const VS = `#version 300 es
layout(location=0) in vec4 a;layout(location=1) in vec4 b;uniform vec2 uHalf;uniform vec4 uAt;uniform float uTilt;out vec2 p,q;out vec4 r;void main(){float s=sin(uTilt),c=cos(uTilt);q=a.xy;r=b;vec2 z=q*uAt.zw;p=vec2(z.x*c-z.y*s,z.x*s+z.y*c)+uAt.xy;gl_Position=vec4(p.x/uHalf.x,-p.y/uHalf.y,0,1);}`;
const PAPER = `void main(){float f=noise(p*vec2(9.,240.))*noise(p*vec2(31.,60.)+4.);o=vec4(uInk[0]*(tooth(p)+.02-.045*f*step(.55,noise(p*13.)))*(1.-.05*smoothstep(.6,2.2,length(p))),1.);}`;
const HERO = `in vec2 q;uniform sampler2D uPic,uOther,uFill;uniform vec4 uCell,uCell2;uniform vec3 uLev,uLev2;uniform vec2 uFit2,uFitF;uniform int uKind[3],uWhere[3];uniform vec4 uHow[3];uniform float uBoil,uCutout,uSize;
vec4 take(sampler2D s,vec4 cell,vec2 u){if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)return vec4(0);vec4 c=texture(s,cell.xy+clamp(u,.003,.997)*cell.zw);return vec4(c.rgb/max(c.a,.004),c.a);}
float level(vec3 c,vec3 v){return pow(clamp((dot(c,vec3(.3,.59,.11))-v.x)/(v.y-v.x),0.,1.),v.z);}
/* where on the subject a layer is: h.x picks which one, h.y how much of it */
float where(int w,vec2 z,vec4 h){float e=(noise(z*26.+h.x*90.+uBoil)-.5)*.05;vec2 k=z+h.x*37.;
if(w==0)return 1.;if(w==1){vec2 d=vec2(cos(h.x*6.283),sin(h.x*6.283));return step(0.,dot(z,d)+e+(h.y-.5)*.7);}
if(w==2)return step(1.-(.28+.42*h.y),cloud(k*2.1)+e);if(w==3)return step(1.-(.25+.5*h.y),hash(vec2(floor((z.y+e*.2)*mix(4.,9.,h.x)+h.x*50.),h.x*99.)));
if(w==4){vec2 c=vec2(h.x-.5,fract(h.x*7.3)-.5)*.7;return step(length((z-c)*vec2(1.,1.3))+e,.3+.4*h.y);}
if(w==5){float m=0.;for(int i=0;i<4;i++){float j=float(i);vec2 c=vec2(hash(vec2(j,h.x*991.)),hash(vec2(j+9.,h.x*991.)))*1.7-.85,s=vec2(.16+.36*hash(vec2(j+20.,h.x*991.)),.06+.15*hash(vec2(j+30.,h.x*991.)))*(.6+.8*h.y);m=max(m,step(max(abs(z.x-c.x)-s.x,abs(z.y-c.y)-s.y)+e*.4,0.));}return m;}
if(w==6){float a=atan(z.y+.15,abs(z.x));return step(.5,fract(a*mix(1.,2.6,h.x)+h.y+e));}return step(abs(z.y-(h.x-.5)*.9+e),.1+.2*h.y);}
void main(){vec2 z=q*1.6,u=z;vec4 other=vec4(0);bool had=false;float cx=abs(uCell.z);
/* the ones that move dots about come first: they say where to look */
for(int i=0;i<3;i++){int k=uKind[i];if(k<1||k>9)continue;vec4 h=uHow[i];if(where(uWhere[i],z,h)<.5)continue;
if(k==1){float y=floor((u.y+h.x)*mix(4.,12.,h.z*h.z));float d=hash(vec2(y,h.x*777.+floor(uBoil*.5)));u.x+=(d<.62?(d-.31)*.95:0.)*h.w;}
else if(k==2)u+=(vec2(cloud(z*1.7+h.x*30.+uBoil*.03),cloud(z*1.7+60.+h.x*30.-uBoil*.03))-.5)*vec2(.9,1.5)*h.w;
else if(k==3){float n=mix(11.,30.,h.z);u=(floor(u*n)+.5)/n;}
else if(k==4)u.x=mod(u.x+h.x,mix(.34,.62,h.z))+(h.x-.5)*.8;
else if(k==5)u.x=h.x<.5?abs(u.x):-abs(u.x);
else if(k==6)u.x+=sin(u.y*mix(24.,60.,h.z)+uBoil)*.028*h.w;}
float n=0.;for(int i=0;i<3;i++)if(uKind[i]==21){n=mix(26.,46.,uHow[i].z);u=(floor(u*n)+.5)/n;}
vec4 s=take(uPic,uCell,u*.5+.5);float L=level(s.rgb,uLev);vec3 c=s.rgb*mix(1.,(L*.82+.06)/max(dot(s.rgb,vec3(.3,.59,.11)),.03),.62);float al=s.a;
for(int i=0;i<3;i++){int k=uKind[i];if(k<10)continue;vec4 h=uHow[i];float m=where(uWhere[i],z,h);if(m<.5)continue;vec3 A=uInk[int(h.z)],B=uInk[int(h.w)];float j=(noise(z*70.+uBoil)-.5)*.12;
if(k==10)c=L<.5?mix(uDark,A,L*2.):mix(A,mix(uLight,B,.25),L*2.-1.);
else if(k==11){float t=L+j;c=t<.26?uDark:t<.5?A:t<.76?B:uLight;}
else if(k==12){vec2 g=rot(.42+h.x)*p*mix(34.,56.,h.y)/uSize;float d=length(fract(g)-.5),t=sqrt(clamp(1.02-L,0.,1.))*.68;c=mix(mix(uLight,B,.3),A,smoothstep(t+.07,t-.07,d));}
else if(k==13){vec2 f=fract((z*.5+.5)*uFitF*(.8+h.y*.7)+h.x*3.);c=texture(uFill,f).rgb;c*=.32+1.02*L;}
else if(k==14){float b=noise(vec2(z.x*3.+z.y*9.,z.y*2.-z.x*34.)+h.x*20.);c=mix(A,B,smoothstep(.55,.8,cloud(z*2.3+h.x*60.)))*(.5+.72*L)*(.88+.24*b);}
else if(k==15)c=mix(uDark,uLight,1.-L)*mix(vec3(1),A,.35);
else if(k==16){float g=mix(3.2,6.,h.y);vec2 f=(z+h.x)*g;f.x+=.5*mod(floor(f.y),2.);float w=hash(floor(f)+h.x*50.);if(length(fract(f)-.5)<.4+j*.3)c=w<.34?A*(.7+.4*L):w<.62?B*(.7+.4*L):w<.8?uLight:texture(uFill,fract(z*.3*uFitF+w)).rgb*(.5+.7*L);}
else if(k==17){float l=sin((z.x*(h.x<.5?1.:-1.)+z.y)*mix(58.,95.,h.y)+noise(z*9.+uBoil)*1.6)*.5+.5;c=mix(uLight,A,smoothstep(L-.06,L+.06,l*.86+.1));}
else if(k==18){float v=min(abs(cloud(z*3.1+h.x*40.)-.5),abs(cloud(z*3.6+h.x*70.+20.)-.48));c=mix(c,uDark,smoothstep(.022,.008,v));if(cloud(z*5.+h.x*80.)>.66-h.y*.1)c=uDark;}
else if(k==19){float v=cloud(z*3.4+h.x*40.)+.5*noise(z*17.+h.x*20.)-.25;if(v>.62-.2*h.y)al=0.;else if(v>.58-.2*h.y)c=uDark;}
else if(k==20){vec4 t=take(uOther,uCell2,u*uFit2*.5+.5);float l=level(t.rgb,uLev2);al=t.a;L=l;c=h.y<.5?t.rgb*mix(1.,(l*.82+.06)/max(dot(t.rgb,vec3(.3,.59,.11)),.03),.62):(l<.5?mix(uDark,A,l*2.):mix(A,uLight,l*2.-1.));}
else if(k==21){vec2 f=abs(fract((z)*n)-.5);float x=smoothstep(.2,.1,min(abs(f.x-f.y),1.));c=mix(c,h.y<.5?c:mix(A,B,step(.5,L)),.55)*(.62+.55*x);}
else if(k==22)c=pow(c,vec3(.8))*1.12;}
/* cut out with scissors, not quite on the line, and printed on paper */
float cut=al+(noise(p*85.)-.5)*.3*uCutout;al=smoothstep(.5-.06,.5+.06,cut);if(uCutout<.5){vec2 g=1.-abs(z);al*=smoothstep(0.,.02,min(g.x,g.y)-.02-.03*noise(z*14.));}
if(al<.01)discard;o=vec4(c*tooth(p)*(.965+.07*noise(p*230.)),al);}`;
/* scraps: 0 a small picture, 1 a dot-screen sun, 2 a torn piece of colored or printed paper, 3 the subject's shadow in one ink */
const BIT = `in vec2 q;uniform sampler2D uPic;uniform vec4 uCell,uTint;uniform vec3 uLev;uniform int uMode;uniform float uSeed;uniform vec2 uFlip;
void main(){vec2 z=q;vec4 c;if(uMode==1){vec2 g=rot(.5)*p*46.;float d=length(fract(g)-.5),l=length(z);float t=mix(.78,.12,smoothstep(.55,1.,l));if(l>1.||d>t)discard;c=vec4(uTint.rgb,1);}
else if(uMode==2){vec2 e=1.-abs(z);float n=.06*noise(z*9.+uSeed)+.035*noise(z*33.+uSeed);if(min(e.x,e.y)<n)discard;c=vec4(uTint.a>.5?uTint.rgb*(.93+.1*noise(vec2(z.x*2.,z.y*40.))):texture(uPic,fract(z*.5*uFlip+.5)).rgb,1);if(min(e.x,e.y)<n+.03)c.rgb=mix(c.rgb,vec3(1),.75);}
else{vec2 u=z*uFlip*.5+.5;vec4 s=texture(uPic,uCell.xy+clamp(u,.003,.997)*uCell.zw);float a=s.a;s.rgb/=max(a,.004);
if(uMode==3){float w=.36+.3*sin(p.x*90.)*sin(p.y*90.);if(a<w)discard;c=vec4(uTint.rgb*(.9+.2*noise(p*50.)),1);}
else{a=smoothstep(.42,.58,a+(noise(p*85.)-.5)*.3);if(a<.01)discard;float l=pow(clamp((dot(s.rgb,vec3(.3,.59,.11))-uLev.x)/(uLev.y-uLev.x),0.,1.),uLev.z);vec3 k=s.rgb*mix(1.,(l*.82+.06)/max(dot(s.rgb,vec3(.3,.59,.11)),.03),.6);if(uTint.a>.5)k=l<.5?mix(uDark,uTint.rgb,l*2.):mix(uTint.rgb,uLight,l*2.-1.);c=vec4(k,a);}}
o=vec4(c.rgb*tooth(p),c.a);}`;
/* marks: a ribbon with a dry, uneven edge. r: how far along, across, how long, which kind */
const MARK = `in vec4 r;uniform vec3 uTint;uniform float uGrow,uSeed;
void main(){if(r.x>uGrow)discard;float y=abs(r.y),k=r.w;if(k>1.5){vec2 g=rot(.3)*p*40.;float d=length(fract(g)-.5);if(d>.74-.42*r.x-.3*y*y)discard;}
else{float n=noise(vec2(r.x*r.z*22.,r.y*1.5+uSeed)),e=k>.5?.62+.5*n:.72+.36*n;if(y>e)discard;if(k<.5&&noise(vec2(r.x*r.z*4.,r.y*7.+uSeed*3.))<.2+.18*r.x)discard;if(k>.5&&noise(p*120.)<.2)discard;}
o=vec4(uTint*tooth(p),1);}`;

/* ---------- treatments ---------- */
/* `m` is the maker: m.r the dice, m.ink() one of the four inks, m.on(kind, region, how much, …) a layer on the subject,
   m.back and m.front what goes behind and in front. Families: print, paint, torn, collage */
const RECIPES = [
  { of: 'print', make(m) { const a = m.ink(), b = m.ink(a); m.on('duo', 'all', 1, a, b); m.shadow(b, m.r.in(.05, .09)); if (m.more(.5)) m.contour(a, 2); } },
  { of: 'print', make(m) { const a = m.ink(), b = m.ink(a); m.on('print', 'all', m.r(), a, b); if (m.r.odds(.5)) m.on('print', 'half', .5, b, a); m.disc(b, true); } },
  { of: 'print', make(m) { const a = m.ink(), b = m.ink(a); m.on('post', 'all', 1, a, b); m.around(m.r.odds(.5) ? 4 : 3); } },
  { of: 'print', make(m) { const a = m.ink(); m.on('hatch', 'all', m.r(), a, a); m.on('paint', 'oval', m.r(), m.ink(a), m.ink(a)); if (m.more(.6)) m.contour(m.ink(a), 3); } },
  { of: 'paint', make(m) { const a = m.ink(), b = m.ink(a); m.on('duo', 'all', 1, a, 0); m.on('paint', 'blots', .6, b, b); m.petals(m.ink(b)); } },
  { of: 'paint', make(m) { m.torn(m.ink(), 0, .5); m.scribble(); if (m.r.odds(.5)) m.on('bright', 'all', 1); m.contour(m.ink(), 1); } },
  { of: 'paint', make(m) { const a = m.ink(), b = m.ink(a); m.on('bright', 'all', 1); m.on('paint', 'rays', m.r(), a, b); m.contour(b, 4, .05); } },
  { of: 'paint', make(m) { m.on('paint', 'band', m.r(), m.ink(), m.ink()); m.on('crack', 'half', .4); m.contour(m.ink(), 2); m.ticks(m.ink()); } },
  { of: 'paint', make(m) { m.cage(); m.on('paint', 'oval', .2, m.ink(), m.ink()); m.crown(); } },
  { of: 'torn', make(m) { m.on('slip', 'slabs', .7, r0(m), 1.1); m.on('fill', 'blocks', m.r()); m.disc(m.ink(), true); m.torn(0, 1, .25); } },
  { of: 'torn', make(m) { const a = m.ink(), b = m.ink(a); m.on('slip', 'all', 1, r0(m), 1.2); m.on('duo', 'blocks', .9, a, b); m.on('paint', 'slabs', .1, b, b); } },
  { of: 'torn', make(m) { m.on('burn', 'half', m.r.in(.5, 1)); m.on('crack', 'blots', .7); if (m.more(.5)) m.flecks(); } },
  { of: 'torn', make(m) { m.on('melt', 'blots', 1, .5, 1); m.on('duo', 'blots', .3, m.ink(), m.ink()); m.beams(); } },
  { of: 'torn', make(m) { m.on('coarse', 'half', .5, m.r(), 1); m.on('negative', 'blocks', m.r(), m.ink(), 0); m.ticks(m.ink()); } },
  { of: 'torn', make(m) { m.on('echo', 'band', m.r.in(.5, 1), m.r(), 1); m.on('fill', 'blots', .3); m.contour(m.ink(), 2); } },
  { of: 'collage', make(m) { const a = m.ink(); m.on('other', 'half', m.r(), a, a); m.shadow(m.ink(a), m.r.in(-.08, .08)); if (m.more(.4)) m.torn(a, 0, .3); } },
  { of: 'collage', make(m) { m.on('fill', 'blots', .7); m.disc(m.ink(), false); m.sides(); } },
  { of: 'collage', make(m) { m.on('dots', 'all', m.r(), m.ink(), m.ink()); m.contour(m.ink(), 1); if (m.more(.4)) m.stack(); } },
  { of: 'collage', make(m) { m.on('fill', 'all', m.r()); m.on('bright', 'all', 1); m.beams(); m.contour(m.ink(), 2); } },
  { of: 'collage', make(m) { m.crown(); m.on('stitch', 'all', m.r(), m.ink(), m.ink()); m.ticks(m.ink()); } },
  { of: 'collage', make(m) { m.stack(); m.torn(m.ink(), 0, .4); m.scribble(); } },
  { of: 'collage', make(m) { m.on('other', 'blocks', m.r.in(.6, 1), m.ink(), 1); m.on('other', 'band', .4, m.ink(), 1); m.around(2); } },
  { of: 'collage', make(m) { m.on('flip', 'all', 1); m.on('fill', 'rays', m.r()); m.contour(m.ink(), 4, .045); } },
];
const r0 = m => m.r() * .9;
const FAMILIES = { mix: 'Everything', print: 'Printed', paint: 'Painted and scribbled', torn: 'Torn and glitched', collage: 'Collage' };

self.Cutout = class Cutout {
  constructor(canvas, { seed = 1, small = false } = {}) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: !small, alpha: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); if (!gl) throw Error('no WebGL 2');
    this.canvas = canvas; this.small = small; this.ear = new self.Ear(); this.react = 1; this.every = 1; this.keep = 6; this.mess = .6; this.size = 1; this.near = 1; this.boil = 1; this.family = 'mix'; this.time = 0; this.last = -9; this.heard = 0; this.hits = 0; this.pop = 0; this.w = this.h = 2; this.heroes = []; this.fills = []; this.bits = []; this.texs = []; this.at = 0; this.spin = 0;
    const make = (v, f) => { const p = gl.createProgram(), S = [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].map(([t, s]) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); return x; }); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(S.map(x => gl.getShaderInfoLog(x)).join('') || gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i--;) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); } return { p, u }; };
    this.P = Object.fromEntries(Object.entries({ paper: PAPER, hero: HERO, bit: BIT, mark: MARK }).map(([k, f]) => [k, make(VS, HEAD + NOISE + f)]));
    this.quad = gl.createVertexArray(); gl.bindVertexArray(this.quad); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 0, 0, -1, 1, 0, 0, 1, 1, 0, 0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    this.line = gl.createVertexArray(); gl.bindVertexArray(this.line); this.lines = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.lines); for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); }
    this.blank = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.blank); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255])); this.palette('Studio'); this.again(seed);
  }
  again(seed) { this.seed = seed; this.r = dice(seed); this.at = Math.floor(this.r() * 97); this.count = 0; this.was = -1; if (this.heroes.length) this.change(); }
  palette(name) { this.pal = name; const l = (PALETTES[name] || PALETTES.Studio).map(hex); this.inks = new Float32Array(l.flat()); this.ink = l; const [a, b] = lum(l[0]) < lum(l[5]) ? [l[0], l[5]] : [l[5], l[0]]; this.dark = a; this.light = b; }
  resize(w, h) { if (w === this.w && h === this.h) return; this.w = this.canvas.width = w; this.h = this.canvas.height = h; }
  cast({ heroes, fills, bits }) { const gl = this.gl; for (const t of this.texs) gl.deleteTexture(t); this.texs = []; const up = (x, wrap) => { const t = gl.createTexture(), one = (x.n || 1) < 2; gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, x.image); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); if (one) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, one ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, wrap ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE); this.texs.push(t); return { ...x, sw: x.image.width, sh: x.image.height, image: null, tex: t }; };
    this.heroes = heroes.map(x => up(x)); this.fills = fills.map(x => up(x, true)); this.bits = bits.map(x => up(x)); this.change(); }

  /* what is on the sheet next */
  change() {
    const r = this.r, H = this.heroes; if (!H.length) return; this.last = this.time; this.hits = 0; if (this.count++ % Math.max(1, this.keep) === 0 && this.count > 1) this.at++; const hero = H[this.at % H.length], other = H[(this.at + 1 + Math.floor(r() * Math.max(1, H.length - 1))) % H.length];
    const l = RECIPES.map((x, i) => i).filter(i => (this.family === 'mix' || RECIPES[i].of === this.family) && i !== this.was); this.was = r.pick(l);
    const s = hero.w / hero.h, k = Math.min(1.22 / Math.sqrt(s), 1.55, 1.55 / s), box = [k * s / 2, k / 2], on = [], back = [], front = [], mess = this.mess, bits = this.bits, ink = this.ink;
    const shape = (w, h, x) => { const a = x.w / x.h, b = w / h; return a > b ? [w, w / a] : [h * a, h]; }, bit = () => r.pick(bits), put = (l, o) => l.push(o), edge = (a, k = 1) => [Math.cos(a) * (box[0] + .1) * k, Math.sin(a) * (box[1] + .1) * k];
    const m = { r, more: p => r() < p * mess * 1.6, ink: (not = 0) => { let i; do i = 1 + Math.floor(r() * 4); while (i === not); return i; },
      on(kind, where, much = .5, a = 1, b = 1) { on.push({ kind: MOVE[kind] || COLOR[kind], where: REGION[where], how: [r(), much, a, b] }); },
      shadow(c, d) { put(back, { is: 'shade', x: d, y: Math.abs(d) * .7, c }); }, disc(c, over) { if (!m.more(.75)) return; const a = r.in(0, TAU), [x, y] = edge(a, .8); put(over && r.odds(.5) ? front : back, { is: 'disc', x, y, w: r.in(.17, .34), c }); },
      torn(c, printed, big) { if (!m.more(.7)) return; put(back, { is: 'torn', x: r.in(-.5, .5) * box[0], y: r.in(.1, .9) * box[1] * r.sign(), w: r.in(.3, .55) + big * .2, h: r.in(.1, .24) + big * .15, tilt: r.in(-.25, .25), c: printed ? 0 : c, fill: Math.floor(r() * 9), seed: r() * 50 }); },
      /* brush strokes that follow the subject's outline, a little way off */
      contour(c, n, w = .024) { n = Math.round(n * (.35 + mess)); for (let i = 0; i < n; i++) { const a = r.in(0, TAU), l = r.in(.35, .9), k = r.in(1, 1.22); put(front, { is: 'mark', kind: 0, w: w * r.in(.8, 1.4), c: r.odds(.7) ? c : m.ink(), at: t => edge(a + l * t, k * (1 + .035 * Math.sin(t * 9 + a))), seed: r() * 40 }); } },
      petals(c) { const n = 7 + Math.floor(r() * 7), from = r.in(0, TAU), span = r.in(1.4, TAU); for (let i = 0; i < n; i++) { const a = from + span * i / n; put(back, { is: 'mark', kind: 0, w: r.in(.035, .06), c, at: t => edge(a, .96 + .34 * t), seed: r() * 40 }); } },
      ticks(c) { if (!m.more(.8)) return; for (const s of [-1, 1]) for (let i = -1; i < 2; i++) { const a = (s < 0 ? Math.PI : 0) + i * .3 + r.in(-.06, .06), z = r() * 9; put(front, { is: 'mark', kind: 1, w: .017, c, at: t => { const [x, y] = edge(a, 1.02 + .26 * t); return [x, y + .022 * Math.sin(t * 14 + z)]; }, seed: r() * 40 }); } },
      scribble() { const x = r.in(-.7, .7) * box[0], y = r.in(-.6, .6) * box[1], n = 6 + Math.floor(r() * 6), h = r.in(.3, .6) * box[1], w = r.in(.08, .17), z = r() * 9; put(front, { is: 'mark', kind: 1, w: .0085, c: r.odds(.7) ? 5 : m.ink(), n: 150, at: t => [x + w * Math.cos(t * n * TAU + z) + w * .9 * Math.sin(t * 5 + z), y + (t - .5) * 2 * h + w * .55 * Math.sin(t * n * TAU + z)], seed: r() * 40 }); },
      cage() { const [w, h] = [box[0] * 1.22, box[1] * 1.2], c = 5, L = (at, n) => put(front, { is: 'mark', kind: 1, w: .0085, c, at, n, seed: r() * 40 }); for (let i = -3; i < 4; i++) L(t => [w * i / 3 * Math.sin(Math.min(1, t * 1.7) * Math.PI / 2), -h * 1.05 + 2.05 * h * t], 30); for (const y of [-.42, .3, 1]) L(t => [w * Math.cos(t * TAU) * (y < 0 ? .93 : 1), h * y + .06 * Math.sin(t * TAU)], 60); },
      flecks() { for (let i = 0; i < 14; i++) { const a = r.in(0, TAU), [x, y] = edge(a, r.in(.8, 1.4)), l = r.in(.012, .05); put(front, { is: 'mark', kind: 1, w: r.in(.01, .03), c: r.odds(.6) ? 5 : m.ink(), at: t => [x + l * t, y + l * .4 * t], n: 3, seed: r() * 40 }); } },
      /* two long rays out of the middle of the subject, printed in dots */
      beams() { if (!m.more(.6)) return; const y = -.18 * box[1], a = r.in(-.5, .5); for (const s of [-1, 1]) { const c = m.ink(), b = s < 0 ? Math.PI + a : a; put(front, { is: 'mark', kind: 2, w: .26, taper: 1, c, at: t => [s * box[0] * .3 + Math.cos(b) * 2.6 * t, y + Math.sin(b) * 2.6 * t], n: 8, seed: r() * 40 }); } },
      small(l, b, x, y, big, o = {}) { if (!b) return; const [w, h] = shape(big, big, b); put(l, { is: 'pic', b, x, y, w: w / 2, h: h / 2, tilt: r.in(-.14, .14), c: 0, ...o }); },
      crown() { const b = bit(); if (b && m.more(.9)) { const [w, h] = shape(box[0] * 1.15, .42, b); put(front, { is: 'pic', b, x: r.in(-.12, .12) * box[0], y: -box[1] - h * .24, w: w / 2, h: h / 2, tilt: r.in(-.2, .2), c: r.odds(.35) ? m.ink() : 0 }); } },
      sides() { const b = bit(), far = Math.min(this.w / Math.min(this.w, this.h) - .12, box[0] + .36), big = r.in(.45, .75), y = r.in(-.05, .3), c = r.odds(.3) ? m.ink() : 0; if (m.more(.9)) for (const s of [-1, 1]) m.small(back, b, s * far, y, big, { tilt: 0, flip: s, c }); },
      stack() { const b = bit(), s = r.sign(), x = s * box[0] * .7, y = -box[1] * r.in(.3, .8), big = r.in(.26, .38); if (m.more(1)) for (let i = 0; i < 3; i++) m.small(front, b, x + s * i * .09, y + i * .12, big, { tilt: 0 }); },
      around(n) { for (let i = 0; i < Math.round(n * (.5 + mess)); i++) { const a = r.in(0, TAU), [x, y] = edge(a, .95); m.small(back, bit(), x, y, r.in(.3, .5), { tilt: a + 1.57, c: r.odds(.35) ? m.ink() : 0 }); } },
    };
    RECIPES[this.was].make(m); this.now = { hero, other, box, on: on.slice(0, 3), back, front, fill: this.fills[Math.floor(r() * this.fills.length)], tilt: r.in(-.05, .05), dx: r.in(-.02, .02), dy: r.in(-.02, .02) };
  }
  bump() { this.at++; this.count = 1; this.change(); }
  hear(L, R, rate, dt) { const e = this.ear; e.hear(L, R, rate, dt); this.time += dt; if (e.count !== this.heard) { this.heard = e.count; this.hits++; } this.pop = Math.max(this.pop * Math.exp(-dt * 9), e.hit * this.react);
    const since = this.time - this.last; if (since > .345 && (this.hits >= this.every || since > 2.2 + this.every * .4)) this.change(); }
  cell(it, i) { const n = it.run * 2 - 2, y = n > 0 ? i % n : 0, f = (it.n || 1) < 2 ? 0 : y < it.run ? y : n - y; return [(f % it.cols) * it.w / it.sw, Math.floor(f / it.cols) * it.h / it.sh, it.w / it.sw, it.h / it.sh]; }
  draw() {
    const gl = this.gl, D = this.now, u = Math.min(this.w, this.h), W = this.w / u, H = this.h / u, tick = Math.floor(this.time * 12), jig = dice(tick * 77 + this.seed), boil = Math.floor(tick / 2) % 60 * this.boil, age = this.time - this.last, px = 2 / u, z = this.size * this.near;
    const use = (k, at, tilt = 0) => { const P = this.P[k]; gl.useProgram(P.p); gl.uniform2f(P.u.uHalf, W, H); gl.uniform4f(P.u.uAt, ...at); gl.uniform1f(P.u.uTilt, tilt); gl.uniform1f(P.u.uPx, px); gl.uniform3fv(P.u.uInk, this.inks); gl.uniform3f(P.u.uDark, ...this.dark); gl.uniform3f(P.u.uLight, ...this.light); return P.u; }, tex = (i, t) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t || this.blank); };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h); gl.disable(gl.BLEND); gl.bindVertexArray(this.quad); use('paper', [0, 0, W, H]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); if (!D) return; gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE);
    const wob = this.boil, cx = D.dx + (jig() - .5) * .012 * wob, cy = D.dy + (jig() - .5) * .012 * wob, lean = D.tilt + (jig() - .5) * .02 * wob, beat = 1 + .07 * Math.round(this.pop * 4) / 4, k = z * beat, hc = this.cell(D.hero, Math.floor(this.time * (D.hero.fps || 1)));
    const lay = l => { for (const o of l) { const jx = (jig() - .5) * .012 * wob, jy = (jig() - .5) * .012 * wob, ink = o.c ? this.ink[o.c] : [1, 1, 1];
      if (o.is === 'mark') { const n = o.n || 26, v = new Float32Array((n + 1) * 16), P = Array.from({ length: n + 1 }, (_, i) => o.at(i / n)); let long = 0; for (let i = 0; i <= n; i++) { const a = P[Math.max(0, i - 1)], b = P[Math.min(n, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], q = Math.hypot(dx, dy) || 1, w = o.w * (o.taper ? i / n : 1), wx = (jig() - .5) * .006 * wob, wy = (jig() - .5) * .006 * wob; if (i) long += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); for (const s of [0, 1]) { const y = s * 2 - 1, j = (i * 2 + s) * 8; v[j] = P[i][0] - dy / q * w * y + wx; v[j + 1] = P[i][1] + dx / q * w * y + wy; v[j + 4] = i / n; v[j + 5] = y; v[j + 7] = o.kind; } } for (let i = 0; i <= n; i++) v[i * 16 + 6] = v[i * 16 + 14] = long;
        gl.bindVertexArray(this.line); gl.bindBuffer(gl.ARRAY_BUFFER, this.lines); gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW); const U = use('mark', [D.dx, D.dy, z, z]); gl.uniform3f(U.uTint, ...ink); gl.uniform1f(U.uGrow, Math.min(1, Math.ceil(age * 12 + .01) / 3)); gl.uniform1f(U.uSeed, o.seed + boil * .37); gl.drawArrays(gl.TRIANGLE_STRIP, 0, (n + 1) * 2); gl.bindVertexArray(this.quad); continue; }
      const shade = o.is === 'shade', it = shade ? D.hero : o.b, w = shade ? D.box[0] * k : o.w * z, h = shade ? D.box[1] * k : (o.h ?? o.w) * z, U = use('bit', [D.dx + (o.x) * z + jx + (shade ? cx - D.dx : 0), D.dy + o.y * z + jy + (shade ? cy - D.dy : 0), w, h], shade ? lean : (o.tilt || 0) + (jig() - .5) * .03 * wob);
      gl.uniform1i(U.uMode, shade ? 3 : o.is === 'disc' ? 1 : o.is === 'torn' ? 2 : 0); gl.uniform1f(U.uSeed, (o.seed || 0) + boil); gl.uniform2f(U.uFlip, o.flip || 1, 1); gl.uniform4f(U.uTint, ...ink, o.c ? 1 : 0); gl.uniform1i(U.uPic, 0); if (it) { tex(0, it.tex); gl.uniform4f(U.uCell, ...(shade ? hc : this.cell(it, 0))); gl.uniform3f(U.uLev, ...it.levels); } else if (o.is === 'torn') { const f = this.fills[o.fill % Math.max(1, this.fills.length)]; tex(0, f?.tex); gl.uniform2f(U.uFlip, 1, h / w); } gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } };
    lay(D.back);
    { const U = use('hero', [cx, cy, D.box[0] * k * 1.6, D.box[1] * k * 1.6], lean), a = D.hero, b = D.other, f = D.fill, sa = a.w / a.h, sb = b.w / b.h; tex(0, a.tex); tex(1, b.tex); tex(2, f?.tex); gl.uniform1i(U.uPic, 0); gl.uniform1i(U.uOther, 1); gl.uniform1i(U.uFill, 2); gl.uniform4f(U.uCell, ...hc); gl.uniform4f(U.uCell2, ...this.cell(b, 0)); gl.uniform3f(U.uLev, ...a.levels); gl.uniform3f(U.uLev2, ...b.levels); gl.uniform2f(U.uFit2, sa > sb ? sa / sb : 1, sa > sb ? 1 : sb / sa); gl.uniform2f(U.uFitF, 1, (f ? f.w / f.h : 1) / sa); gl.uniform1f(U.uBoil, boil); gl.uniform1f(U.uCutout, a.cut ? 1 : 0); gl.uniform1f(U.uSize, z);
      gl.uniform1iv(U.uKind, new Int32Array([0, 1, 2].map(i => D.on[i]?.kind || 0))); gl.uniform1iv(U.uWhere, new Int32Array([0, 1, 2].map(i => D.on[i]?.where || 0))); gl.uniform4fv(U.uHow, new Float32Array([0, 1, 2].flatMap(i => D.on[i]?.how || [0, 0, 0, 0]))); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    lay(D.front); gl.activeTexture(gl.TEXTURE0);
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
};
Object.assign(self.Cutout, { PALETTES, FAMILIES, RECIPES });
}
