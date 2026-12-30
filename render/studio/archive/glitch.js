/* Glitch: the picture broken the way signals, tapes and files break. Like the
   feedback (feedback.js) it sits over whatever is up and knows nothing about it,
   and its settings are plain data that scenes, films and undo can hold.

     const x = Glitch({ small });                         // small: the lighter one, for phones
     x.hear(L, R, rate, dt);                              // moves the signals on
     ctx.drawImage(x.draw(canvas, gx, dt), 0, 0);         // `gx`: Glitch.fix({...})
     x.free();

   Every knob but the last few is one kind of break, off at 0. They run in this order:
   things that move the picture, the datamosh, the pixel sort, the JPEG, then color and tape.
   A step whose knobs are all at 0 is skipped. Patches work as they do for feedback.
   No clock and no random numbers but its own, so the same sound makes the same film. */
self.Glitch = (() => {
'use strict';
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), { MOST, SOURCES, patches, wired, moved } = Feedback;
const KNOBS = {
  slice: { name: 'Slices', at: 0, group: 'Tear' }, block: { name: 'Loose blocks', at: 0 }, roll: { name: 'Lost hold', at: 0 }, shard: { name: 'Shatter', at: 0 },
  mosh: { name: 'Datamosh', at: 0, group: 'Smear' }, sort: { name: 'Pixel sort', at: 0 }, smear: { name: 'Stretch', at: 0 },
  split: { name: 'Channel shift', at: 0, group: 'Corrupt' }, bend: { name: 'Data bend', at: 0 }, jpeg: { name: 'JPEG rot', at: 0 }, dither: { name: 'Few colors', at: 0 },
  tape: { name: 'Worn tape', at: 0, group: 'Screen' }, scan: { name: 'Scanlines', at: 0 }, snow: { name: 'Static', at: 0 },
  strength: { name: 'Strength', at: 100, group: 'All of it' }, size: { name: 'Size of the pieces', at: 45 }, rate: { name: 'How fast it changes', at: 45 },
};
const BREAKS = Object.keys(KNOBS).slice(0, 14);
const WHEN = { always: 'All the time', kick: 'On the kick', beat: 'On any beat', burst: 'In random bursts' }, WAY = { across: 'Sideways', down: 'Up and down' }, WHERE = { over: 'Over the feedback', under: 'Into the feedback' };
const CHOICES = [['when', 'When it breaks', WHEN, true], ['way', 'Sorts and stretches', WAY], ['where', 'With feedback on', WHERE]];
const START = { on: false, when: 'always', way: 'across', where: 'over', ...Object.fromEntries(Object.entries(KNOBS).map(([k, v]) => [k, v.at])) };
for (let i = 0; i < MOST; i++) Object.assign(START, { ['pf' + i]: '', ['pt' + i]: '', ['pa' + i]: 0 });
const NAME = /^(k:[a-z]{1,12}|layer)$/i, known = t => Object.hasOwn(KNOBS, t) || NAME.test(t);
/** Anything from outside is rebuilt field by field. */
function fix(o) {
  const s = { ...START }; if (!o || typeof o !== 'object') return s;
  for (const k in KNOBS) if (Number.isFinite(o[k])) s[k] = clamp(o[k], 0, 100); s.on = o.on === true; for (const [k, , of] of CHOICES) if (Object.hasOwn(of, String(o[k]))) s[k] = o[k];
  for (let i = 0; i < MOST; i++) if (Object.hasOwn(SOURCES, String(o['pf' + i])) && known(String(o['pt' + i]))) { s['pf' + i] = o['pf' + i]; s['pt' + i] = o['pt' + i]; s['pa' + i] = Number.isFinite(o['pa' + i]) ? clamp(o['pa' + i], -100, 100) : 50; }
  return s;
}
const P = (name, o, l) => ({ name, fx: wired({ ...START, on: true, ...o }, l) });
const PRESETS = {
  signal: P('Bad signal', { slice: 34, split: 34, roll: 14, scan: 28, snow: 14, size: 40 }, [['kick', 'slice', 60], ['high', 'split', 40], ['beat', 'roll', 30]]),
  tape: P('Worn tape', { tape: 66, split: 10, snow: 12, roll: 8, rate: 40 }, [['low', 'tape', 40], ['kick', 'roll', 45]]),
  rain: P('Pixel rain', { sort: 40, way: 'down', split: 6 }, [['low', 'sort', 50], ['slow', 'sort', 18]]),
  mosh: P('Datamosh', { mosh: 88, size: 45 }, [['kick', 'mosh', -40], ['wander', 'size', 20]]),
  file: P('Broken file', { jpeg: 62, bend: 26, block: 16, size: 55, rate: 30 }, [['jump', 'jpeg', 35], ['beat', 'bend', 50]]),
  cuts: P('Cut by the kick', { when: 'kick', slice: 78, block: 44, split: 52, bend: 20, size: 60 }, []),
  shatter: P('Shattered', { shard: 46, split: 16, size: 62, rate: 22 }, [['kick', 'shard', 65], ['high', 'split', 35]]),
  stretch: P('Stretched', { smear: 60, way: 'across', slice: 10, rate: 20 }, [['mid', 'smear', 45], ['jump', 'size', 40]]),
  old: P('Old computer', { dither: 72, scan: 34, block: 6, size: 48 }, [['low', 'dither', 25], ['beat', 'block', 45]]),
  ruin: P('Beyond repair', { slice: 30, block: 24, mosh: 62, sort: 38, split: 30, bend: 16, jpeg: 34, tape: 22, size: 55 }, [['kick', 'slice', 60], ['low', 'sort', 45], ['jump', 'bend', 40], ['wander', 'mosh', 40]]),
};
/** Something nobody chose: two to five breaks, and what moves them. */
function surprise(rnd = Math.random) {
  const any = l => l[Math.floor(rnd() * l.length)], r = (a, b) => Math.round(a + rnd() * (b - a)), mix = l => l.map(x => [rnd(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]), use = mix(BREAKS).slice(0, r(2, 5)), from = mix(Object.keys(SOURCES)), o = { ...START, on: true, when: any(['always', 'always', 'always', 'kick', 'beat', 'burst']), way: any(['across', 'down']), size: r(20, 85), rate: r(15, 70) };
  for (const k of use) o[k] = r(28, 82); return wired(o, o.when === 'always' ? use.slice(0, 4).map((k, i) => [from[i], k, (rnd() < .2 ? -1 : 1) * r(25, 70)]) : []);
}

/* ---------- the steps ---------- */
const VERT = '#version 300 es\nout vec2 v;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);v=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
in vec2 v;out vec4 o;
uniform sampler2D a,b,c;uniform vec2 full;uniform float asp,unit,size,tick,time,way;
const vec3 Y=vec3(.299,.587,.114);
uvec3 stir(uvec3 x){x=x*1664525u+1013904223u;x.x+=x.y*x.z;x.y+=x.z*x.x;x.z+=x.x*x.y;x^=x>>16u;x.x+=x.y*x.z;x.y+=x.z*x.x;x.z+=x.x*x.y;return x;}
vec3 rnd(float x,float y,float z){return vec3(stir(uvec3(ivec3(floor(vec3(x,y,z)))+70000)))/4294967296.;}
float wavy(float x,float s){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(rnd(i,s,3.).x,rnd(i+1.,s,3.).x,f);}
`;
/* where each point of the picture is taken from, and the three colors pulled apart */
const MOVE = HEAD + `
uniform float slice,block,roll,shard,smear,split,tape,slip;
void main(){
  vec2 p=v;float shade=1.;
  if(shard>0.){                              /* pieces of glass, each one slid and turned about its own middle */
    float n=mix(15.,3.,size);vec2 q=p*vec2(asp,1.)*n,g=floor(q),near=vec2(0.),cell=vec2(0.);float d1=9.,d2=9.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 k=g+vec2(x,y);vec2 s=k+.1+.8*rnd(k.x,k.y,11.).xy;float d=distance(q,s);if(d<d1){d2=d1;d1=d;near=s;cell=k;}else d2=min(d2,d);}
    vec3 r=rnd(cell.x,cell.y,floor(tick/5.)+20.);float t=(r.z-.5)*shard*1.8,k=cos(t),s=sin(t);q=near+mat2(k,s,-s,k)*(q-near)*(1.-.25*shard*r.x)+(r.xy-.5)*shard*n*.28;
    p=q/n/vec2(asp,1.);shade=1.+shard*(r.y-.5)*.35-shard*.5*(1.-smoothstep(0.,.035,d2-d1));}
  if(roll>0.){                               /* the screen loses hold of the picture: it rolls, and leans where it tears */
    float at=fract(p.y+slip),lean=exp(-abs(fract(p.y-time*.23)-.5)*9.);p.x+=roll*(.22*lean*sin(p.y*7.+time*3.)+.05*(wavy(p.y*9.+time*2.,5.)-.5));
    float e=min(at,1.-at);shade*=slip>0.?smoothstep(.0,.022,e+.022*(1.-min(1.,roll*4.))):1.;p.y=at;}
  if(slice>0.){                              /* strips thrown sideways: a few wide, more of them thin */
    float n=mix(46.,5.,size);for(int i=0;i<3;i++){float k=float(i),y=p.y*n*(1.+k*1.7);y+=wavy(y*.37,tick+k)*1.6;vec3 r=rnd(floor(y),tick+k*97.,k+30.);if(r.x<slice*(.55-.12*k))p.x+=(r.y-.5)*slice*(.75-.18*k);}}
  if(block>0.){                              /* squares showing some other part of the picture */
    for(int i=0;i<2;i++){float k=float(i),n=mix(26.,4.,size)*(1.+k*1.5);vec2 g=floor(p*vec2(asp*(.55+.45*k),1.)*n);vec3 r=rnd(g.x+k*50.,g.y,floor(tick*(.5+.5*k))+40.),s=rnd(g.y,g.x+k*50.,floor(tick*(.5+.5*k))+41.);if(r.x<block*.42)p+=(vec2(r.y,r.z)-.5)*vec2(.9,.5)*(.25+block*.75)*step(.15,s.x);}}
  if(smear>0.){                              /* one line of the picture, dragged out */
    vec2 q=way>.5?p.yx:p;float n=mix(90.,9.,size),y=q.y*n+wavy(q.y*13.,8.)*2.;for(int i=0;i<2;i++){float k=float(i);vec3 r=rnd(floor(y*(1.+k*2.3)),floor(tick*.5)+k*60.,50.+k);float from=r.y,to=from+(.12+r.z*.7)*smear;if(r.x<smear*.85&&q.x>from&&q.x<to)q.x=from+(q.x-from)*.012;}p=way>.5?q.yx:q;}
  if(tape>0.){                               /* the tape is never quite level, and the head jumps at the foot */
    float y=floor(p.y*full.y/(unit*2.));p.x+=(rnd(y,floor(time*24.),60.).x-.5)*tape*.007+(wavy(p.y*5.+time*1.7,9.)-.5)*tape*.03;float f=smoothstep(.05*tape+.015,0.,v.y);p.x+=f*tape*(.12+.1*rnd(y,floor(time*24.),61.).x);
    float cr=fract(time*.13+.3),d=abs(v.y-cr);if(d<.03*tape)p.x+=(rnd(y,floor(time*24.),62.).x-.5)*.14*tape*(1.-d/(.03*tape));}
  vec2 s=vec2(0.);if(split>0.){vec3 r=rnd(floor(v.y*mix(24.,3.,size)),tick,70.);float k=split*split;s=vec2(k*(.045+.075*(r.x-.35)),k*.022*(r.y-.5));}
  vec3 x=texture(a,p).rgb;if(split>0.)x=vec3(texture(a,p+s).r,x.g,texture(a,p-s).b);
  o=vec4(x*shade,1.);}`;
/* a video with its whole pictures lost: only what moved is kept, and it is put onto the wrong picture.
   a: the picture now, b: the picture before, c: what this step made last time */
const MOSH = HEAD + `
uniform float mosh,fresh,fps,turn;
float lum(sampler2D t,vec2 p,vec2 r){return dot(texture(t,p+r).rgb+texture(t,p-r).rgb+texture(t,p+vec2(r.x,-r.y)).rgb+texture(t,p+vec2(-r.x,r.y)).rgb,Y)*.25;}
void main(){
  vec3 now=texture(a,v).rgb;if(fresh>.5){o=vec4(now,1.);return;}
  float side=unit*mix(8.,44.,size);vec2 px=side/full,g=floor(v/px),m=(g+.5)*px,r=px*.28;
  float l=lum(a,m,r),w=lum(b,m,r);vec2 grad=vec2(lum(a,m+vec2(px.x*.6,0.),r)-lum(a,m-vec2(px.x*.6,0.),r),lum(a,m+vec2(0.,px.y*.6),r)-lum(a,m-vec2(0.,px.y*.6),r))/1.2;
  vec2 flow=clamp((w-l)*grad/(dot(grad,grad)+.0012),-1.,1.)*px;
  vec3 k=rnd(g.x,g.y,turn);flow=flow*(1.+mosh*1.6)+(rnd(g.x,g.y,floor(turn/90.)+80.).xy-.5)*px*.05*mosh*fps;
  vec3 old=texture(c,v-flow).rgb+(now-texture(b,v).rgb)*mix(1.,.45,mosh);
  float back=pow(1.-mosh,2.2)*.35+.0012;o=vec4(k.x<1.-pow(1.-back,fps)?now:clamp(old,0.,1.),1.);}`;
/* the pixel sort. Pixels between two darker ones make a run, and turned up far enough the dark ones join in, and each run is put in order from
   dark to light. LOAD marks where runs begin, SUM numbers them, ORDER swaps pairs until every
   run is in order (a bitonic sort), and LAY puts the runs back where they were */
const RUNS = `
uniform float sort;uniform int N;uniform ivec2 dim;
ivec2 at(ivec2 q){return way>.5?q.yx:q;}
int off(int line){return int(rnd(floor(float(line)/unit),0.,90.).x*float(N));}
bool inn(vec3 x,int line){float l=dot(x,Y),r=rnd(floor(float(line)/unit),7.,91.).x;return r<.35+sort*.9&&l>mix(.72,-.62,sort)+(r-.5)*.2;}
`;
const LOAD = HEAD + RUNS + `
vec3 get(ivec2 q){return texture(a,(vec2(at(q))+.5)/vec2(at(dim))).rgb;}
void main(){ivec2 q=at(ivec2(gl_FragCoord.xy));vec3 x=get(q);bool k=inn(x,q.y),s=((q.x+off(q.y))%N)==0||q.x==0;if(!s)s=!k||!inn(get(q-ivec2(1,0)),q.y)||rnd(float(q.x)/(unit*7.),float(q.y)/unit,92.).x<.1*(1.15-sort)&&int(floor(float(q.x)/(unit*7.)))!=int(floor(float(q.x-1)/(unit*7.)));o=vec4(x,s?1./255.:0.);}`;
const SUM = HEAD + RUNS + `
uniform int hop;
void main(){ivec2 q=at(ivec2(gl_FragCoord.xy));vec4 x=texelFetch(a,at(q),0);int i=q.x+off(q.y);if(q.x>=hop&&(i-hop)/N==i/N)x.a+=texelFetch(a,at(q-ivec2(hop,0)),0).a;o=x;}`;
const ORDER = HEAD + RUNS + `
uniform int hop;
bool less(vec4 x,vec4 y){float d=x.a-y.a;return abs(d)>.002?d<0.:dot(x.rgb,Y)<dot(y.rgb,Y);}
void main(){ivec2 q=at(ivec2(gl_FragCoord.xy));vec4 x=texelFetch(a,at(q),0);int f=off(q.y),i=q.x+f,j=i^hop,r=j-f;if(r>=0&&r<dim.x){vec4 y=texelFetch(a,at(ivec2(r,q.y)),0);if(i<j?less(y,x):less(x,y))x=y;}o=x;}`;
const LAY = HEAD + RUNS + `
void main(){ivec2 f=at(ivec2(gl_FragCoord.xy)),q=ivec2(min(f.x/2,dim.x-1),f.y);vec3 x=texture(b,(vec2(at(q))+.5)/vec2(at(dim))).rgb;o=vec4(inn(x,q.y)?texelFetch(a,at(q),0).rgb:texelFetch(b,at(f),0).rgb,1.);}`;
/* a real JPEG: squares of 8 by 8 turned into waves, most of the waves thrown away, and turned back.
   Numbers are kept around a half, so a sheet that can't hold less than nothing still works */
const WAVE = HEAD + `
uniform float jpeg;uniform int stage;uniform float grain;
const mat3 TO=mat3(.299,-.1687,.5,.587,-.3313,-.4187,.114,.5,-.0813),BACK=mat3(1.,1.,1.,0.,-.3441,1.772,1.402,-.7141,0.);
float wav(int k,int n){return (k==0?.35355339:.5)*cos(3.14159265*float((2*n+1)*k)/16.);}
vec3 get(ivec2 q){if(stage==0)return TO*(textureLod(a,(vec2(q)*grain+grain*.5)/full,0.).rgb-.5);return (texelFetch(a,q,0).rgb-.5)*8.;}
void main(){
  ivec2 q=ivec2(gl_FragCoord.xy);if(stage==3)q/=int(grain);bool flat_=stage==0||stage==3;int i=flat_?q.x:q.y,k=i&7,z=i-k;vec3 s=vec3(0.);
  for(int n=0;n<8;n++){vec3 x=get(flat_?ivec2(z+n,q.y):ivec2(q.x,z+n));s+=x*(stage<2?wav(k,n):wav(n,k));}
  if(stage==1){ivec2 w=q&7,g=q>>3;float hi=float(w.x+w.y);vec3 step_=vec3(1.,1.7,1.7)*jpeg*jpeg*(.22+hi*.22)*(hi<.5?.55:1.);s=floor(s/max(step_,.002)+.5)*step_;
    float t=floor(tick*.34);vec3 r=rnd(float(g.y),t,100.);                /* one bad number, and the rest of the row is wrong from there on */
    if(r.x<jpeg*jpeg*.42&&float(g.x)>r.y*full.x/grain/8.){vec3 e=rnd(float(g.y),t,101.)-.5;if(hi<.5)s+=e*vec3(2.2,4.,4.)*jpeg;else if(r.z<.4)s=s.yxz*1.4;}
    vec3 d=rnd(float(g.x),float(g.y),t+102.);if(d.x<jpeg*jpeg*.05&&hi<3.)s+=(d.yzx-.5)*2.4*jpeg;}
  if(stage==3)o=vec4(clamp(BACK*s+.5,0.,1.),1.);else o=vec4(s/8.+.5,1.);}`;
/* what is wrong with the numbers and the screen, and how much of all of it is let through. b: the picture as it came */
const LAST = HEAD + `
uniform float bend,dither,tape,scan,snow,strength;
float bay(ivec2 p){int r=0;for(int i=0;i<3;i++){int x=(p.x>>i)&1,y=(p.y>>i)&1;r=r*4+((x^y)*2+y);}return (float(r)+.5)/64.;}
void main(){
  vec2 p=v,fc=gl_FragCoord.xy;ivec2 cell=ivec2(0);
  if(dither>0.){float s=max(1.,floor(unit*mix(1.5,9.,size)*mix(.4,1.,min(1.,dither*1.5))+.5));cell=ivec2(fc/s);p=(vec2(cell)+.5)*s/full;}
  vec3 x=texture(a,p).rgb;
  if(tape>0.){float l=dot(x,Y);vec3 m=vec3(0.);float n=0.;for(int i=-2;i<7;i++){float w=1.-abs(float(i)-2.)*.17;m+=texture(a,p-vec2(float(i)*unit*(1.+4.*tape)/full.x,0.)).rgb*w;n+=w;}m/=n;float soft=dot(m,Y);x=mix(x,vec3(mix(l,soft,.35)+(l-soft)*.5*tape)+(m-soft)*(1.+.35*tape),min(1.,tape*1.6));
    float y=floor(fc.y/(unit*2.)),t=floor(time*24.);vec3 r=rnd(y,t,110.);float run=step(r.x,.035*tape)*step(r.y,p.x)*step(p.x,r.y+.05+.3*r.z*tape);x=mix(x,vec3(.78+.2*rnd(floor(fc.x/unit/3.),y,t).x),run*.8);
    float foot=smoothstep(.05*tape+.015,0.,v.y);x=mix(x,vec3(rnd(floor(fc.x/unit/2.),y,t+3.).x),foot*.55*tape);x=mix(x,x*.9+vec3(.05,.045,.06),tape*.6);}
  if(bend>0.){                               /* bytes that were read as something else */
    float n=mix(30.,4.,size),y=floor(v.y*n+wavy(v.y*9.,tick)*1.5);vec3 r=rnd(y,floor(tick*.6),120.),k=rnd(y,floor(tick*.6),121.);
    if(r.x<bend*.85&&v.x>(r.y-.45)*1.3&&v.x<r.y+.25+k.z*.6){ivec3 i=ivec3(clamp(x,0.,1.)*255.);int kind=int(k.x*5.);vec3 z;
      if(kind==0)z=x.brg;else if(kind==1)z=vec3(i^ivec3(k*vec3(255.,200.,255.)*(.4+.6*bend)))/255.;else if(kind==2)z=fract(x*(1.+3.*bend)+k.y*.3);else if(kind==3)z=vec3((i<<2)&255)/255.;else z=vec3(1.-x.g,x.r,x.b);
      x=mix(x,z,min(1.,.35+bend));}}
  if(dither>0.){float n=floor(mix(7.,1.,pow(dither,.7))+.5),q=bay(cell)-.5;vec3 z=clamp(floor(x*n+.5+q*.98)/n,0.,1.);x=mix(x,z,min(1.,dither*4.));}
  if(snow>0.){float t=floor(time*30.);vec2 g=floor(fc/max(1.,unit*1.3));vec3 r=rnd(g.x,g.y,t+130.);x+=(r.x-.5)*snow*.75;float l=floor(fc.y/(unit*2.));vec3 k=rnd(l,t,131.);if(k.x<snow*snow*.3)x=mix(x,vec3(r.y),.75*step(k.y,v.x)*step(v.x,k.y+.15+k.z*.5));}
  if(scan>0.){float h=unit*3.4,s=.5+.5*cos(6.2831853*fc.y/h);x*=1.-scan*.72*s*(1.-.35*dot(x,Y));vec3 m=.5+.5*cos(6.2831853*(fc.x/(unit*3.)-vec3(0.,.333,.667)));x*=mix(vec3(1.),.62+.76*m,scan*.6);x*=1.+scan*.42;x*=1.-scan*.35*pow(length(v-.5)*1.3,3.);}
  o=vec4(clamp(mix(texture(b,v).rgb,x,strength),0.,1.),1.);}`;

function make({ small = false } = {}) {
  const canvas = document.createElement('canvas'), most = small ? 960 : 1920, ears = Feedback.Ears(), sig = ears.sig; let gl = null, kind, pr, pics, sheets = {}, W = 0, H = 0, time = 0, ticks = 0, slip = 0, frames = 0, moshed = false, first = true, gone = false, lost = false;
  /* random bursts: a wait, then a moment of trouble */
  let seed = 29, wait = .4, left = 0; const dice = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const tex = (w, h, near) => { const t = gl.createTexture(), f = near ? gl.NEAREST : gl.LINEAR; gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (w) gl.texImage2D(gl.TEXTURE_2D, 0, kind[0], w, h, 0, gl.RGBA, kind[1], null); return t; };
  const wipe = s => { if (s) { gl.deleteTexture(s.t); gl.deleteFramebuffer(s.f); } };
  /** A sheet to draw on, by name, made when it is first asked for and again if its size changed. */
  function sheet(name, w, h, near) {
    let s = sheets[name]; if (s && s.w === w && s.h === h) return s; wipe(s); const t = tex(w, h, near), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && kind[1] !== gl.UNSIGNED_BYTE) { wipe({ t, f }); delete sheets[name]; kind = [gl.RGBA8, gl.UNSIGNED_BYTE]; return sheet(name, w, h, near); } return (sheets[name] = { t, f, w, h });
  }
  function program(frag) { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i--; ) { const n = gl.getActiveUniform(p, i); u[n.name] = [gl.getUniformLocation(p, n.name), n.type]; } return { p, u }; }
  const FRAGS = { MOVE, MOSH, LOAD, SUM, ORDER, LAY, WAVE, LAST };
  function start() {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); if (!gl) throw Error('webgl2'); kind = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float') ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE];
    pr = {}; gl.bindVertexArray(gl.createVertexArray()); sheets = {}; pics = [tex(), tex()]; gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); first = true; moshed = false; W = H = 0;
  }
  /* a computer can take its graphics back at any time. The next frame begins again from nothing */
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; lost = true; }); canvas.addEventListener('webglcontextrestored', () => { lost = false; });
  let base = {};
  function paint(name, to, from, set = {}) {
    const p = (pr[name] ||= program(FRAGS[name])); gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null); gl.viewport(0, 0, to ? to.w : W, to ? to.h : H); gl.useProgram(p.p);
    from.forEach((t, n) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); }); const all = { ...base, ...set, a: 0, b: 1, c: 2 };
    for (const k in p.u) { const [l, t] = p.u[k], v = all[k]; if (v === undefined) continue; if (t === gl.FLOAT_VEC2) gl.uniform2f(l, ...v); else if (t === gl.INT_VEC2) gl.uniform2i(l, ...v); else if (t === gl.FLOAT) gl.uniform1f(l, v); else gl.uniform1i(l, v); } gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function hear(L, R, rate, dt) { ears.hear(L, R, rate, dt); if (left > 0) left -= dt; else if ((wait -= dt) <= 0) { left = .12 + dice() * .55; wait = .35 + dice() * 2.4; } return sig; }
  /** This picture, broken. */
  function draw(from, gx, dt) {
    if (gone || lost) return from; if (!gl) start();
    const k = Math.min(1, most / Math.max(from.width, from.height)), w = Math.max(16, Math.round(from.width * k)), h = Math.max(16, Math.round(from.height * k)); if (w !== W || h !== H) { W = canvas.width = w; H = canvas.height = h; moshed = false; }
    pics.reverse(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pics[0]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from); if (first) { gl.bindTexture(gl.TEXTURE_2D, pics[1]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from); first = false; }
    /* where every knob is now, after what is patched to it and whether this is a moment for breaking */
    const l = patches(gx), at = {}, open = gx.when === 'kick' ? clamp(sig.kick * 1.25) : gx.when === 'beat' ? clamp(sig.beat * 1.4) : gx.when === 'burst' ? (left > 0 ? 1 : 0) : 1; for (const x in KNOBS) at[x] = moved(gx[x], x, l, sig); this.at = at; const u = {}; for (const x of BREAKS) { const v = at[x] / 100 * open; u[x] = v < .008 ? 0 : v; }
    const n = clamp(dt * 60, .05, 4); time = (time + dt) % 3600; ticks = (ticks + dt * .5 * 44 ** (at.rate / 100)) % 60000; frames = (frames + 1) % 60000; if (u.roll) slip = (slip + dt * u.roll * u.roll * 1.6) % 1; else { slip += (Math.round(slip) - slip) * (1 - Math.exp(-dt * 10)); slip = slip > .996 || slip < .004 ? 0 : slip; }
    const unit = Math.max(1, Math.max(W, H) / 1100), size = at.size / 100, way = gx.way === 'down' ? 1 : 0; base = { full: [W, H], asp: W / H, unit, size, tick: Math.floor(ticks), time, way, ...u };
    let A = sheet('A', W, H), B = sheet('B', W, H), flip = () => { [A, B] = [B, A]; };
    /* the datamosh works on the picture as it came, so what is torn after it doesn't smear into it */
    let src = pics[0]; if (u.mosh) { const now = frames & 1 ? 'M' : 'N', was = frames & 1 ? 'N' : 'M', M = sheet(now, W, H), N = sheet(was, W, H); paint('MOSH', M, [pics[0], pics[1], N.t], { fresh: moshed ? 0 : 1, fps: n, turn: frames }); src = M.t; moshed = true; } else moshed = false;
    if (u.slice || u.block || u.roll || u.shard || u.smear || u.split || u.tape || slip) { paint('MOVE', A, [src], { roll: Math.max(u.roll, slip ? .05 : 0), slip }); src = A.t; flip(); }
    if (u.sort) {
      const half = Math.ceil((way ? H : W) / 2), line = way ? W : H, dim = [half, line], N = small ? 64 : 256, s = { N, dim }, sz = way ? [line, half] : [half, line]; let S = sheet('S' + way, ...sz, true), T = sheet('T' + way, ...sz, true); const go = (name, more) => { paint(name, T, [S.t], { ...s, ...more }); [S, T] = [T, S]; };
      paint('LOAD', S, [src], s); for (let i = 1; i < N; i <<= 1) go('SUM', { hop: i }); for (let i = 2; i <= N; i <<= 1) { go('ORDER', { hop: i - 1 }); for (let j = i >> 2; j; j >>= 1) go('ORDER', { hop: j }); }
      paint('LAY', A, [S.t, src], s); src = A.t; flip();
    }
    if (u.jpeg) { const grain = Math.max(1, Math.round(unit * (1 + size * 3))), w = Math.ceil(W / grain / 8) * 8, h = Math.ceil(H / grain / 8) * 8, X = sheet('X', w, h, true), Z = sheet('Z', w, h, true); paint('WAVE', X, [src], { stage: 0, grain }); paint('WAVE', Z, [X.t], { stage: 1, grain }); paint('WAVE', X, [Z.t], { stage: 2, grain }); paint('WAVE', A, [X.t], { stage: 3, grain }); src = A.t; flip(); }
    paint('LAST', null, [src, pics[0]], { strength: at.strength / 100 }); return canvas;
  }
  return { canvas, sig, at: {}, hear, draw, clear() { moshed = false; first = true; }, free() { gone = true; try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (e) {} } };
}
return Object.assign(make, { KNOBS, CHOICES, SOURCES, PRESETS, START, MOST, BREAKS, WHEN, WAY, WHERE, fix, patches, wired, surprise });
})();
