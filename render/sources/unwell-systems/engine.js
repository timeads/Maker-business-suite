/* Unwell systems: rules that make moving patterns, and knobs for the rules.

     const s = new Systems(canvas, { seed: 7 });
     s.system('glow'); s.palette('Lagoon'); s.set('shape', 'petal'); s.knobs.size = .7;
     each frame:  s.hear(left, right, sampleRate, seconds);  s.draw();

   Everything a person can choose is in SYSTEMS: `choices` are lists to pick one
   from, `knobs` go from 0 to 1. The page builds its controls from that table and
   `shuffle` picks from it, so a new shape or rule is one name there and one line
   in the shader (or in RULES) in the same place.
   No clock and no random numbers but the seed's. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, ease = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const dice = seed => { let r = seed >>> 0; const f = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.pick = a => a[Math.floor(f() * a.length)]; f.in = (a, b) => a + (b - a) * f(); f.int = n => Math.floor(f() * n); f.sign = () => (f() < .5 ? -1 : 1); return f; };

/* six colors that go round: the first is the darkest, the last the lightest */
const PALETTES = {
  Lagoon: ['#04102e', '#1238d6', '#0fa3a3', '#c8f7d4', '#7a4bff', '#f4fbff'],
  Ember: ['#17060c', '#a10f1e', '#ff6a1a', '#ffd9b0', '#7a3fb8', '#fff3e6'],
  Meadow: ['#07150a', '#127a2c', '#a8d61f', '#f7f3c4', '#e04f8a', '#ffffff'],
  Sherbet: ['#2a0d3f', '#ff4f8b', '#ffb02e', '#fff1a8', '#33c6c0', '#fffaf2'],
  Copper: ['#0b1418', '#0e5a63', '#c0632b', '#f2c48a', '#4a2a5e', '#f7efe2'],
  Ink: ['#050505', '#3a3a3a', '#8d8d8d', '#dcdcdc', '#5e5e5e', '#ffffff'],
  Persimmon: ['#1a1a16', '#f2501e', '#1f4a7a', '#9ab1b7', '#f2a7bd', '#dce8d8'],
  Afterglow: ['#140329', '#b9ff2c', '#8d45ff', '#d0b2ff', '#ff5fae', '#f4edff'],
  Glacier: ['#08202e', '#0b6db3', '#ff6f4d', '#edc3ba', '#86c7d3', '#e4f0f4'],
  Rust: ['#1a0f0a', '#dd5c2b', '#ebba74', '#f5dcb8', '#4f8f8a', '#fbeedd'],
  Candy: ['#2b0a2e', '#dd1068', '#0097b8', '#a6bed3', '#ffcb33', '#ffd3e2'],
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

const SYSTEMS = {
  glow: { name: 'Glow', about: 'Shapes in rows, rings or spirals, with colors that keep passing through them', sounds: ['tide', 'swarm'], palette: 'Lagoon', every: 5.2,
    choices: {
      shape: { name: 'Shape', of: { dot: 'Dots', square: 'Squares', diamond: 'Diamonds', triangle: 'Triangles', hex: 'Hexagons', petal: 'Flowers', ring: 'Rings', leaf: 'Leaves', star: 'Stars', cross: 'Crosses', any: 'All of them' } },
      layout: { name: 'Layout', of: { brick: 'Bricks', grid: 'Grid', rings: 'Rings', spiral: 'Spiral', fan: 'Fan', wave: 'Waves' } },
      motion: { name: 'Motion', of: { slide: 'Slide past', breathe: 'Breathe', turn: 'Turn', orbit: 'Circle', ripple: 'Ripple', swing: 'Swing' } },
    },
    knobs: { size: ['Size', .8], count: ['How many', .25], echo: ['Echoes', .5], melt: ['Melt', .3], vary: ['Differences', .35], flow: ['Color speed', .45] } },
  trace: { name: 'Trace', about: 'Figures from equations, drawn with hundreds of threads, that turn into one another', sounds: ['sonar', 'ticks'], palette: 'Ink', every: 4.4,
    choices: {
      figure: { name: 'Figure', of: { field: 'Magnet', knot: 'Knot', bell: 'Jellyfish', shell: 'Shell', rose: 'Rose', pendulum: 'Pendulum', wing: 'Butterfly', globe: 'Globe' } },
      line: { name: 'Drawn with', of: { threads: 'Threads', dots: 'Dots', hoops: 'Hoops' } },
      notes: { name: 'Notes', of: { on: 'Equation and readings', off: 'None' } },
    },
    knobs: { threads: ['Threads', .5], turns: ['Turns', .3], petals: ['Petals', .35], wobble: ['Wobble', .4], spin: ['Spin', .45], glow: ['Brightness', .5] } },
  two: { name: 'Two sides', about: 'Two sides share a board. Low sounds play for one, high sounds for the other', sounds: ['chip', 'rumble'], palette: 'Ink', every: 3.1,
    choices: {
      rule: { name: 'Rule', of: { crowd: 'Follow the crowd', chance: 'Copy a neighbor', sand: 'Falling sand', life: 'Life', drift: 'Drifting rows', triangles: 'Triangles' } },
      cell: { name: 'Board', of: { square: 'Squares', lined: 'Lined squares', dot: 'Dots', diamond: 'Diamonds', half: 'Half squares', hatch: 'Hatching' } },
      piece: { name: 'Pieces', of: { square: 'Squares', circle: 'Circles', triangle: 'Triangles', hex: 'Hexagons', none: 'None' } },
      panes: { name: 'Windows', of: { change: 'Keep changing', one: 'One', few: 'A few', many: 'Many' } },
    },
    knobs: { fine: ['Fine board', .3], pieces: ['Pieces', .55], tilt: ['Tilt', .5], zoom: ['Zoom', .45], speed: ['Speed', .5] } },
};

const HEAD = `#version 300 es
precision highp float;precision highp int;
const float TAU=6.2831853;
uniform vec3 uPal[6];uniform float uT,uHit,uPx;uniform vec2 uHalf;uniform vec3 uEar;
float hash(vec2 p){uvec2 v=uvec2(ivec2(floor(p)))*uvec2(1597334673u,3812015801u);uint n=(v.x^v.y)*1597334673u;n=(n^(n>>16))*2246822519u;n^=n>>13;return float(n>>8)/16777216.;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
`;
const SHAPE = `
float poly(vec2 p,float n,float r){float a=atan(p.x,p.y),s=TAU/n;a=mod(a+s*.5,s)-s*.5;return length(p)*cos(a)-r;}
/* how far outside a shape of size r; in the order of SYSTEMS.glow */
float shape(int k,vec2 p,float r){
if(k==0)return length(p)-r;
if(k==1)return max(abs(p.x),abs(p.y))-r*.88;
if(k==2)return (abs(p.x)+abs(p.y)-r*1.12)*.7071;
if(k==3)return poly(p+vec2(0,r*.16),3.,r*.6);
if(k==4)return poly(p,6.,r*.92);
if(k==5)return (length(p)-r*(.76+.24*cos(5.*atan(p.x,p.y))))*.8;
if(k==6)return abs(length(p)-r*.72)-r*.24;
if(k==7){vec2 q=abs(rot(.785)*p);float b=r*.75;return length(q+vec2(0,0)+vec2(b*.72,0))-r*1.22;}
if(k==8)return (length(p)-r*(.66+.34*pow(abs(cos(2.5*atan(p.x,p.y))),2.5)))*.7;
vec2 q=abs(p);return min(max(q.x-r*.94,q.y-r*.34),max(q.y-r*.94,q.x-r*.34));}
`;
const FLAT = `#version 300 es
out vec2 q;void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1);gl_Position=vec4(q*2.-1.,0,1);}`;

const GLOW = HEAD + SHAPE + `in vec2 q;out vec4 o;uniform ivec3 uA,uB;uniform float uFront,uK[6],uSpin,uFlow;
vec3 ramp(float x){x=fract(x)*6.;int i=int(x);return mix(uPal[i],uPal[(i+1)%6],smoothstep(0.,1.,fract(x)));}
void main(){vec2 p=(q*2.-1.)*uHalf;
/* a new pattern comes in behind a growing circle */
ivec3 w=length(p)<uFront?uB:uA;int lay=w.y,mo=w.z;
float n=mix(3.5,12.,uK[1]*uK[1]),t=uSpin,u,v,sx=1.,px=n*uPx,ring=0.;
if(lay==2||lay==4){vec2 c=lay==4?p-vec2(-uHalf.x*.9,-uHalf.y):p;float l=length(c)*n,g=floor(l);ring=max(1.,floor(TAU*(g+.5)+.5));if(lay==4)ring=ceil(ring/4.)*4.;u=atan(c.y,c.x)/TAU*ring;v=l;sx=TAU*l/ring;}
else if(lay==3){float s=floor(n*2.2),l=max(length(p),1e-4);u=atan(p.y,p.x)/TAU*s;v=log(l)*s/TAU*1.+atan(p.y,p.x)/TAU*2.-t*.35;ring=s;px=s/TAU/l*uPx;}
else{vec2 c=p;if(lay==5)c.y+=.06*sin(c.x*5.+t*.7);u=c.x*n;v=c.y*n;}
float row=floor(v),side=mod(row,2.)*2.-1.;/* a spiral meets itself two rows further on */if(lay==3)row=mod(row,2.);if(lay==0||lay==5||lay==3)u+=.5*mod(row,2.);
float late=uK[4]*(row*.7);if(mo==0)u+=side*t*.32;if(mo==5)u+=.5*sin(t*.9+late);
float col=floor(u);if(ring>0.)col=mod(col,ring);vec2 id=vec2(col,row),c=vec2((fract(u)-.5)*sx,fract(v)-.5);float h=hash(id+7.);
float far=lay<2||lay==5?length(vec2((floor(u)+.5)/n,(row+.5)/n)):abs(row)*.13,ph=t+(h*2.+row*.35+col*.2)*uK[4]*2.;
float r=.5*mix(.45,.97,uK[0]),r0=r;vec2 c0=c;
if(mo==1)r*=.72+.28*sin(ph*1.5);if(mo==2)c=rot(ph*.8)*c;if(mo==3){r*=.76;c-=.12*vec2(cos(ph*1.7),sin(ph*1.7));}if(mo==4)r*=.66+.34*sin(far*9.-t*2.4);
r*=1.+.1*uHit;int k=w.x==10?int(h*9.999):w.x;float d=shape(k,c,r);
/* near a shape the space takes its outline; further off it runs on into the next one */
float open=mix(d,length(c0)-r0*.9,smoothstep(0.,.14,d)),ground=mix(max(open,0.),.25*(1.-cos(TAU*(u-.0))*cos(TAU*v)*.9),uK[3]),e=mix(.1,.62,uK[2]),base=uFlow;
float along=.16*uK[4]*sin((ring>0.?u*TAU*2./ring:u*.9)+t*.5)+.06*side*uK[4];
float outer=base+along+e*.5*log(ground*7.+.16),inner=base+.42+along+.22*uK[4]*(h-.5)+e*.9*pow(clamp(1.+d/r,0.,1.),2.);
float a=clamp(.5-d/max(px,1e-4)*.8,0.,1.);vec3 z=mix(ramp(outer),ramp(inner),a);
/* a thin bright edge that comes with the high sounds */
z=mix(z,uPal[5],exp(-abs(d)*46.)*.4*uEar.z);z=mix(z,ramp(base+.2),smoothstep(.35,1.2,px));
float rim=length(p)-uFront;z=mix(uPal[5],z,smoothstep(0.,.02,abs(rim)));
o=vec4(z,1);}`;

const THREADS = HEAD + `uniform ivec3 uFig;uniform float uMorph,uN,uM,uP,uQ,uWob,uYaw,uLift,uSizeUp;uniform int uHoop;uniform sampler2D uWave;out float vA,vC;
/* s runs along a thread, a across the threads (in four layers); in the order of SYSTEMS.trace */
vec3 fig(int f,float s,float a,float lay,float h){float t=s*TAU,b=a*TAU;
if(f==0){float L=.42+.2*lay,r=L*pow(sin(s*3.14159),2.);return r*1.25*vec3(sin(s*3.14159)*cos(b),cos(s*3.14159)*1.25,sin(s*3.14159)*sin(b));}
if(f==1){float P=2.+floor(uP*2.99),Q=2.*floor(uQ*2.99)+3.;if(P==4.&&false)Q+=0.;float R=.62+.25*cos(Q*t),w=.035+.035*lay,g=b+t*3.;vec2 d=vec2(cos(P*t),sin(P*t));return vec3(d*(R+w*cos(g)),.3*sin(Q*t)+w*sin(g));}
if(f==2){float beat=sin(uT*2.2),R=(.62+.07*beat)*(.7+.13*lay);if(s<.4){float x=s/.4*1.75;return vec3(cos(b)*sin(x)*R,.5+.34*cos(x)*(1.-.12*beat),sin(b)*sin(x)*R);}float x=(s-.4)/.6,sw=.12*x*sin(x*(6.+5.*uP)-uT*2.6+h*4.);return vec3(cos(b)*(R*.98-.34*x*(1.+.3*h)+sw),.44-x*(.75+.55*h),sin(b)*(R*.98-.34*x+sw));}
if(f==3){float T=TAU*(1.6+2.4*uP)*s,e=exp(.19*(T-TAU*(1.6+2.4*uP)))*.8,w=e*(.3+.09*lay);vec2 d=vec2(cos(T),sin(T));return vec3(d*(e*.72+w*cos(b)),w*sin(b)*1.2);}
if(f==4){float k=2.+floor(uQ*6.),r=(.35+.65*abs(cos(t*k*.5)))*(.24+.22*lay+.06*a);return vec3(cos(t)*r,sin(t)*r,.55*r*r-.2+.1*sin(t*k+uT)*a);}
if(f==5){float T=t*(5.+floor(uP*7.)),o=(a+lay)*.16,d=exp(-s*1.1);return vec3(sin(T*2.+o)*d*.68,sin(T*3.+o*2.+uT*.2)*d*.95,cos(T+o*3.)*d*.45);}
if(f==6){float T=t*(1.+floor(uP*3.)*2.),r=(exp(sin(T))-2.*cos(4.*T)+pow(sin((2.*T-3.14159)/24.),5.))*(.15+.026*lay+.008*a);float fl=.75+.3*sin(uT*2.4);return vec3(sin(T)*r*fl,-cos(T)*r*1.05,abs(sin(T)*r)*(1.-fl)*2.);}
float i=.25+.75*fract(a*3.+lay*.25);vec3 p=vec3(cos(t),sin(t)*cos(i*3.1416),sin(t)*sin(i*3.1416));return p*(.5+.1*lay+.05*sin(t*(2.+floor(uQ*8.))+uT*2.));}
void main(){float along=float(uHoop==1?gl_InstanceID:gl_VertexID)/((uHoop==1?uN:uM)-1.),ac=float(uHoop==1?gl_VertexID:gl_InstanceID)/((uHoop==1?uM:uN)-1.),x=min(ac*4.,3.9999),lay=floor(x),a=fract(x),h=hash(vec2(uHoop==1?floor(ac*90.):float(gl_InstanceID),3));
float m=smoothstep(0.,1.,clamp(uMorph*1.6-h*.6,0.,1.));vec3 p=fig(uFig.x,along,a,lay,h);if(m>0.)p=mix(p,fig(uFig.y,along,a,lay,h),m);
float wv=textureLod(uWave,vec2(along,.5),0.).r;p*=1.+uWob*(wv*.34+uHit*.07*sin(h*50.));p+=uWob*.05*vec3(sin(along*9.+uT+h*5.),cos(along*11.-uT*.8+h*7.),0.);
p.xz=rot(uYaw)*p.xz;p.yz=rot(.42*sin(uYaw*.37+.6))*p.yz;float z=2.7/(2.7-p.z);vec2 at=p.xy*z*uSizeUp;at.y+=uLift;gl_Position=vec4(at/uHalf,0,1);
float pulse=pow(.5+.5*sin(TAU*(along*2.-uT*.42+h)),3.);vA=(.3+.9*pulse)*(.55+.6*uEar.y)*mix(.6,1.25,clamp(p.z+.5,0.,1.));vC=h;gl_PointSize=max(1.,(1.3+1.8*pulse)*.0022/uPx*z);}`;
const INK = `#version 300 es
precision highp float;in float vA,vC;out vec4 o;uniform float uGain;void main(){o=vec4(vA*uGain,vA*uGain*step(.82,vC),0,1);}`;
const DEVELOP = HEAD + `in vec2 q;out vec4 o;uniform sampler2D uPic,uNotes;uniform float uPaper;void main(){vec2 s=texture(uPic,q).rg;float d=1.-exp(-s.r*1.5),c=clamp(s.g/max(s.r,.001)*1.4,0.,1.);
vec3 g=mix(uPal[0],uPal[5],uPaper),k=mix(uPal[5],uPal[0],uPaper),z=mix(g,mix(k,mix(uPal[2],uPal[1],uPaper),c*.75),d);float n=texture(uNotes,vec2(q.x,1.-q.y)).a;o=vec4(mix(z,k,n),1);}`;

const BOARD = HEAD + SHAPE + `in vec2 q;out vec4 o;uniform highp usampler2D uBoard;uniform vec2 uGrid;uniform vec4 uRect[16],uCam[16],uPiece[18];uniform int uKind[16],uPanes,uPieces,uCell,uForm,uDeep;uniform float uShare,uEdge;
/* 3 by 5 numerals, and a percent sign */
int NUM[11]=int[11](31599,11415,29671,29647,23497,31183,31215,29257,31727,31695,21157);
float digit(int n,vec2 p){if(p.x<0.||p.y<0.||p.x>=3.||p.y>=5.)return 0.;int i=int(p.y)*3+int(p.x);return float((NUM[n]>>(14-i))&1);}
float share(vec2 p,float s){int v=int(s*100.+.5);float x=p.x,c=0.;if(v>=100){c=max(c,digit(1,vec2(x+4.,p.y)));}if(v>9)c=max(c,digit((v/10)%10,vec2(x,p.y)));c=max(c,digit(v%10,vec2(x-4.,p.y)));return max(c,digit(10,vec2(x-8.,p.y)));}
float at(ivec2 c){ivec2 g=ivec2(uGrid);c=((c%g)+g)%g;return float(texelFetch(uBoard,c,0).r);}
void main(){vec2 p=(q*2.-1.)*uHalf;int k=0;for(int i=0;i<uPanes;i++)if(p.x>=uRect[i].x&&p.y>=uRect[i].y&&p.x<uRect[i].z&&p.y<uRect[i].w)k=i;
vec4 r=uRect[k],c=uCam[k];vec2 mid=(r.xy+r.zw)*.5,hf=(r.zw-r.xy)*.5,l=p-mid;float ink;vec3 hot=vec3(-1);
if(uKind[k]==1){/* how much of the board each side has */
float cut=mix(-hf.y,hf.y,clamp(1.-uShare,.17,.83)),up=step(cut,l.y),s=up>.5?uShare:1.-uShare,tall=min((up>.5?hf.y-cut:cut+hf.y)*.6,hf.x*.8);vec2 g=vec2(l.x+hf.x*.86,(up>.5?hf.y:cut)-l.y)/tall*5.-vec2(0,1.4);ink=mix(up,1.-up,share(g,s));}
else{float zoom=c.z;vec2 w=rot(c.w)*l*zoom+c.xy;float px=uPx*zoom;ivec2 id=ivec2(floor(w));vec2 f=fract(w);float v=at(id);ink=v;
if(uCell==1){vec2 e=min(f,1.-f);float ln=min(e.x,e.y);if(ln<max(.05,px*.8))ink=1.-v;}
if(uCell==2)ink=v>.5?smoothstep(px,-px,length(f-.5)-.44):smoothstep(-px,px,length(f-.5)-.12);
if(uCell==3)ink=mix(1.-v,v,smoothstep(px,-px,abs(f.x-.5)+abs(f.y-.5)-.5))*.999;
if(uCell==4){bool up=((id.x+id.y)&1)==0;float a=up?f.x-f.y:f.x+f.y-1.;ivec2 nb=id+(up?ivec2(a>0.?1:-1,0):ivec2(a>0.?1:-1,0));ink=at(nb)>.5&&v<.5?smoothstep(-px,px,abs(a)-.02):v;if(v>.5&&at(nb)<.5)ink=smoothstep(-px,px,a>0.?-a+.5:a+.5);}
if(uCell==5&&v<.5)ink=step(.62,fract((w.x+w.y)*1.5))*step(px,.4);
for(int i=0;i<uPieces;i++){vec4 b=uPiece[i];vec2 g=uGrid,dl=w-b.xy;dl-=g*floor(dl/g+.5);float s=b.z,mine=b.w>0.?1.:0.;
if(i%3==1&&i+1<uPieces){vec2 to=uPiece[i+1].xy-b.xy;to-=g*floor(to/g+.5);float u=clamp(dot(dl,to)/max(dot(to,to),1e-3),0.,1.),d=length(dl-to*u);if(d<uEdge*2.4)ink=d<uEdge?mine:1.-mine;}
if(uForm<4){vec2 z=rot(abs(b.w)-1.)*dl;float d=uForm==0?max(abs(z.x),abs(z.y))-s:uForm==1?length(z)-s:uForm==2?poly(z,3.,s*.62):poly(z,6.,s);if(d<uEdge)ink=d<-uEdge?mine:1.-mine;if(uDeep==1&&i%4==0&&d<-uEdge)ink=step(.5,fract(-d/(uEdge*4.)))>.5?mine:1.-mine;if(i==0&&d<-uEdge*2.)hot=uPal[2];}}}
float line=min(min(l.x+hf.x,hf.x-l.x),min(l.y+hf.y,hf.y-l.y));if(uPanes>1&&line<uPx*2.5){ink=0.;hot.x=-1.;}
o=vec4(hot.x<0.?mix(uPal[0],uPal[5],ink):hot,1);}`;

/* ---------- the rules of the board: one step each, `pull` is how hard each side pushes, -1 to 1 ---------- */
const RULES = {
  crowd(b, n, W, H, r, pull) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let c = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) c += b[((y + j + H) % H) * W + ((x + i + W) % W)]; n[y * W + x] = c + pull * 1.6 + (r() - .5) * 2.4 > 4.5 ? 1 : 0; } },
  chance(b, n, W, H, r, pull) { n.set(b); for (let k = (W * H) >> 1; k--; ) { const x = r.int(W), y = r.int(H), d = r.int(4), v = n[((y + (d === 0) - (d === 1) + H) % H) * W + ((x + (d === 2) - (d === 3) + W) % W)]; if (r() < .5 + (v ? pull : -pull) * .45) n[y * W + x] = v; } },
  sand(b, n, W, H, r, pull) { n.set(b); const up = pull > 0 ? 1 : 0; for (let k = 0; k < 2; k++) for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) { const here = y * W + x, d = r.sign(), below = here + W, side = (y + 1) * W + ((x + d + W) % W); if (n[here] && !n[below]) { n[here] = 0; n[below] = 1; } else if (n[here] && !n[side] && r() < .5) { n[here] = 0; n[side] = 1; } } for (let x = 0; x < W; x++) if (r() < .06 + .2 * Math.abs(pull)) for (let y = 0; y < 3 + r.int(8); y++) n[(up ? y : H - 1 - y) * W + x] = up; },
  life(b, n, W, H, r, pull) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const me = b[y * W + x]; let c = -me; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) c += b[((y + j + H) % H) * W + ((x + i + W) % W)]; n[y * W + x] = c === 3 || (me && c === 2) ? 1 : 0; } for (let k = 0; k < 1 + 3 * Math.max(0, pull + .3); k++) { const x = r.int(W), y = r.int(H); for (let j = 0; j < 14; j++) n[((y + r.int(5)) % H) * W + ((x + r.int(5)) % W)] = 1; } },
  drift(b, n, W, H, r, pull) { for (let y = 0; y < H; y++) { const g = y >> 1, s = (((g * 7919) % 5) - 2) || 1; for (let x = 0; x < W; x++) n[y * W + x] = b[y * W + ((x - s + W * 4) % W)]; if (r() < .3) { const x = r.int(W), w = 3 + r.int(W / 3), v = r() < .5 + pull * .5 ? 1 : 0; for (let i = 0; i < w; i++) n[(y >> 1) * 2 * W + ((x + i) % W)] = n[Math.min(H - 1, (y >> 1) * 2 + 1) * W + ((x + i) % W)] = v; } } },
  /* each new row is worked out from the one before it, three cells at a time */
  triangles(b, n, W, H, r, pull, st) { n.copyWithin(0, 0); n.set(b.subarray(W), 0); const from = (H - 1) * W, to = n.subarray(from); for (let x = 0; x < W; x++) to[x] = (st.code >> (b[from + ((x + W - 1) % W)] * 4 + b[from + x] * 2 + b[from + ((x + 1) % W)])) & 1; if (st.kick) { st.kick = 0; for (let k = 0; k < 3; k++) to[r.int(W)] ^= 1; } if (r() < .012) st.code = r.pick([30, 90, 110, 150, 45, 105]); },
};

const NOTES = {
  field: ['r = L sin²θ', 'every thread is one line of force'], knot: ['r = R + a cos qt', 'one closed loop, wound round a ring'], bell: ['y = cos θ, then x + sin(kx − t)', 'a dome, and waves running down from it'], shell: ['r = eᵇᵗ', 'the same turn, a little larger every time'],
  rose: ['r = |cos kθ|', 'a circle that comes back k times'], pendulum: ['x = e⁻ᵗ sin 2t,  y = e⁻ᵗ sin 3t', 'two swings, dying away together'], wing: ['r = eˢⁱⁿᵗ − 2 cos 4t + sin⁵(t/12)', 'the butterfly curve'], globe: ['x² + y² + z² = r²', 'circles through one middle'],
};

/* the figures that pile their threads on one spot are drawn fainter */
const DENSE = { knot: .34, shell: .5, rose: .5, pendulum: .17, wing: .4, globe: .6 };

self.Systems = class Systems {
  constructor(canvas, { seed = 1, keep = false } = {}) {
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: keep, powerPreference: 'high-performance' })); if (!gl) throw Error('no WebGL 2');
    this.canvas = canvas; this.time = this.spin = this.flow = 0; this.ear = new self.Ear(); this.react = 1; this.auto = false; this.lift = 0; this.seed = seed; this.rnd = dice(seed); this.changed = 0; this.front = 9; this.morph = 1; this.choice = {}; this.knobs = {};
    const make = (a, b) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, a], [gl.FRAGMENT_SHADER, b]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--; ) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
    this.glow = make(FLAT, GLOW); this.threads = make(THREADS, INK); this.develop = make(FLAT, DEVELOP); this.board = make(FLAT, BOARD); gl.bindVertexArray(gl.createVertexArray());
    const tex = (min = gl.LINEAR) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, min], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
    this.wave = tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 512, 1, 0, gl.RED, gl.FLOAT, this.ear.wave); this.pic = tex(); this.notes = tex(); this.cells = tex(gl.NEAREST); this.float = gl.getExtension('EXT_color_buffer_float') && gl.getExtension('EXT_float_blend') !== undefined; this.fbo = gl.createFramebuffer(); this.sheet = document.createElement('canvas'); this.pen = this.sheet.getContext('2d');
    this.palette('Lagoon'); this.resize(canvas.width, canvas.height); this.system('glow');
  }
  resize(w, h) { const gl = this.gl; if (this.w === w && this.h === h) return; this.w = this.canvas.width = w; this.h = this.canvas.height = h; const u = Math.min(w, h * .8); this.W = w / u / 2; this.H = h / u / 2; gl.bindTexture(gl.TEXTURE_2D, this.pic); gl.texImage2D(gl.TEXTURE_2D, 0, this.float ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, this.float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pic, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (this.views) this.window(); }
  palette(name) { this.inks = PALETTES[name] || PALETTES.Lagoon; this.pal = new Float32Array(this.inks.flatMap(hex)); }
  system(name, more = {}) { this.name = SYSTEMS[name] ? name : 'glow'; const s = SYSTEMS[this.name]; this.choice = Object.fromEntries(Object.entries(s.choices).map(([k, c]) => [k, c.of[more[k]] ? more[k] : Object.keys(c.of)[0]])); this.knobs = Object.fromEntries(Object.entries(s.knobs).map(([k, v]) => [k, typeof more[k] === 'number' ? clamp(more[k]) : v[1]])); this.was = { ...this.choice }; this.front = 9; this.morph = 1; this.paper = 0; this.changed = this.time; if (this.name === 'two') this.deal(); }
  index(k, v = this.choice[k]) { return Object.keys(SYSTEMS[this.name].choices[k].of).indexOf(v); }
  /** one thing changes, everything else carries on */
  set(k, v) { const c = SYSTEMS[this.name].choices[k]; if (!c?.of[v] || this.choice[k] === v) return; this.was = { ...this.choice }; this.choice[k] = v; this.changed = this.time; if (this.name === 'glow') this.front = 0; if (this.name === 'trace' && k === 'figure') this.morph = 0; if (this.name === 'two' && k === 'panes') this.window(); }
  shuffle(knobs = true) { const s = SYSTEMS[this.name], r = this.rnd; this.was = { ...this.choice }; for (const k in s.choices) if (k !== 'notes' && k !== 'panes') this.choice[k] = r.pick(Object.keys(s.choices[k].of)); if (knobs) for (const k in s.knobs) this.knobs[k] = r.in(.15, .85); this.front = this.morph = 0; this.changed = this.time; if (this.name === 'two') this.deal(); }
  /* by itself: one new choice at a time, on a hit */
  next() { const s = SYSTEMS[this.name], r = this.rnd; if (this.name === 'two') { this.window(); if (r() < .55) this.set('rule', r.pick(Object.keys(s.choices.rule.of))); if (r() < .6) this.set('cell', r.pick(Object.keys(s.choices.cell.of))); if (r() < .4) this.set('piece', r.pick(['square', 'circle', 'triangle', 'hex'])); } else { const k = this.name === 'trace' ? 'figure' : r.pick(['shape', 'layout', 'motion', 'shape']); this.set(k, r.pick(Object.keys(s.choices[k].of).filter(v => v !== this.choice[k]))); if (this.name === 'trace') { this.paper = r() < .3 ? 1 : 0; if (r() < .4) this.set('line', r.pick(['threads', 'dots', 'hoops'])); this.morph = 0; } } this.changed = this.time; }
  bump() { this.ear.power = this.ear.hit = 1; this.ear.count++; this.next(); }
  hear(L, R, sr, dt) { this.ear.hear(L, R, sr, dt); this.dt = dt; const e = this.ear, k = this.react; this.time += dt; this.spin += dt * (.75 + 1.1 * e.low * k); this.flow += dt * mix(.015, .2, this.knobs.flow ?? .4) * (.6 + 1.2 * e.mid * k); this.front += dt * 1.35 * (.4 + this.front); this.morph = Math.min(1, this.morph + dt * .75); const long = this.time - this.changed, every = SYSTEMS[this.name].every; if (this.auto && ((long > every && e.since < .05) || long > every * 1.5)) this.next(); if (this.name === 'two') this.play(dt); }

  /* ---------- the board ---------- */
  deal() { const r = this.rnd; this.size = [0, 0]; this.owed = 0; this.code = { code: r.pick([30, 90, 110, 150, 45, 105]), kick: 1 }; this.men = Array.from({ length: 18 }, (_, i) => ({ x: r(), y: r(), a: r.in(0, TAU), v: r.in(.03, .12), s: r.in(.035, .1), side: i % 2, turn: r.in(-.5, .5) })); this.grow(); this.window(); }
  grow() { const W = 2 * Math.round(mix(14, 48, this.knobs.fine)), H = Math.round((W * 16) / 9); if (this.size[0] === W) return; const old = this.now, [ow, oh] = this.size, b = new Uint8Array(W * H), r = this.rnd; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) b[y * W + x] = ow ? old[Math.floor((y * oh) / H) * ow + Math.floor((x * ow) / W)] : Math.sin(x * .23 + 2 * Math.sin(y * .11)) + r() - .5 > 0 ? 1 : 0; this.size = [W, H]; this.now = b; this.then = new Uint8Array(W * H); this.dirty = true; }
  play(dt) { this.grow(); const [W, H] = this.size, e = this.ear, r = this.rnd, rule = this.choice.rule; const rate = mix(4, 30, this.knobs.speed) * (.5 + .9 * e.level * this.react), most = rule === 'crowd' || rule === 'chance' ? 30 : W > 60 ? 9 : 5.5; /* rules that turn a square over at every step would flash if they went faster */ this.owed = Math.min(4, this.owed + dt * Math.min(rate, most)); if (e.since < dt) this.code.kick = 1;
    /* who the sound is playing for, and a hand for whoever is losing */
    let count = 0; for (const v of this.now) count += v; const share = count / (W * H), pull = clamp((e.high - e.low) * .8 * this.react + (.5 - share) * 2.4, -1, 1); this.share = share;
    while (this.owed >= 1) { this.owed--; RULES[rule](this.now, this.then, W, H, r, pull, this.code); [this.now, this.then] = [this.then, this.now]; if (this.choice.piece !== 'none') for (let i = this.many(); i--; ) { const m = this.men[i], s = m.s * W * .8, cx = m.x * W, cy = m.y * H; for (let y = Math.ceil(cy - s); y < cy + s; y++) for (let x = Math.ceil(cx - s); x < cx + s; x++) this.now[((y + H) % H) * W + ((x + W) % W)] = m.side; } this.dirty = true; }
    for (const m of this.men) { m.a += m.turn * dt; const v = m.v * dt * (.6 + 3 * (m.side ? e.high : e.low) * this.react); m.x = (m.x + Math.cos(m.a) * v + 1) % 1; m.y = (m.y + (Math.sin(m.a) * v * W) / H + 1) % 1; } }
  many() { return Math.round(2 + 16 * this.knobs.pieces); }
  /* the screen, cut into windows; each looks at the board from its own place */
  window() { const r = this.rnd, { W, H } = this, want = this.choice.panes, [gw, gh] = this.size, n = want === 'one' ? 1 : want === 'few' ? r.pick([3, 4, 5]) : want === 'many' ? r.pick([9, 12, 15]) : r.pick([1, 1, 1, 2, 4, 5, 9, 12]), P = [[-W, -H, W, H]]; while (P.length < n) { P.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1])); const [x0, y0, x1, y1] = P.shift(), k = r.pick([.38, .5, .62]); if (x1 - x0 > (y1 - y0) * r.in(.8, 1.2)) { const x = mix(x0, x1, k); P.push([x0, y0, x, y1], [x, y0, x1, y1]); } else { const y = mix(y0, y1, k); P.push([x0, y0, x1, y], [x0, y, x1, y1]); } }
    this.views = P.map((b, i) => ({ b, kind: i === (n > 1 ? 1 : 9) || (n > 6 && i === 6) ? 1 : 0, x: r() * gw, y: r() * gh, z: (gw / (2 * W)) * (n === 1 ? r.in(.5, 1) : r.in(.2, .75)), a: r.sign() * (r() < .35 ? 0 : r.in(.1, .8)), go: r.in(-.25, .25), vx: r.in(-1, 1), vy: r.in(-1, 1) })); this.deep = r() < .4 ? 1 : 0; this.opened = this.time; }

  /* ---------- the words beside a figure ---------- */
  write() { const g = this.pen, c = this.sheet, { w, h } = this, u = Math.min(w, h * .74) / 1080, W = 1080 * u, x0 = (w - W) / 2, f = this.choice.figure, n = NOTES[f], e = this.ear; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } g.clearRect(0, 0, w, h); g.fillStyle = g.strokeStyle = '#fff'; g.lineWidth = 2 * u; g.textBaseline = 'alphabetic';
    const mid = h / 2 - this.lift * Math.min(w, h * .8), top = mid - 600 * u, end = mid + 545 * u, X = x => x0 + x * u; const line = (...p) => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
    /* four corners, and a ruler down the side */
    for (const [x, y, a, b] of [[X(70), top, 1, 1], [X(1010), top, -1, 1], [X(70), end, 1, -1], [X(1010), end, -1, -1]]) line([x + a * 46 * u, y], [x, y], [x, y + b * 46 * u]); for (let i = 1; i < 20; i++) line([X(70), mix(top, end, i / 20)], [X(i % 5 ? 82 : 96), mix(top, end, i / 20)]);
    const name = SYSTEMS.trace.choices.figure.of[f]; g.font = `700 ${58 * u}px "Familjen Grotesk","Liberation Sans",sans-serif`; g.fillText(name, X(70), top - 74 * u); g.font = `600 ${34 * u}px "Familjen Grotesk","Liberation Sans",sans-serif`; g.fillText(n[0], X(70), top - 26 * u); g.textAlign = 'right'; g.font = `500 ${28 * u}px "Familjen Grotesk","Liberation Sans",sans-serif`; g.fillText(n[1], X(1010), end + 44 * u); g.textAlign = 'left';
    /* what it hears */
    [['Low', e.low], ['Middle', e.mid], ['High', e.high]].forEach(([t, v], i) => { const y = end + (44 + i * 42) * u; g.fillText(t, X(70), y); g.fillRect(X(190), y - 17 * u, 210 * u * v + 2 * u, 14 * u); }); g.beginPath(); for (let i = 0; i < 160; i++) g[i ? 'lineTo' : 'moveTo'](X(470 + i * 3.4), end + (100 - 34 * e.wave[i * 3]) * u); g.stroke(); }

  draw() {
    const gl = this.gl, e = this.ear, k = this.knobs, name = this.name, bind = (m, w = this.w, h = this.h) => { gl.useProgram(m.p); gl.viewport(0, 0, w, h); gl.uniform3fv(m.u.uPal, this.pal); gl.uniform1f(m.u.uT, this.time); gl.uniform1f(m.u.uHit, e.hit * this.react); gl.uniform1f(m.u.uPx, (this.W * 2) / this.w); gl.uniform2f(m.u.uHalf, this.W, this.H); gl.uniform3f(m.u.uEar, e.low, e.mid, e.high); return m.u; }, tex = (n, t) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); };
    if (name === 'glow') { const u = bind(this.glow), at = c => ['shape', 'layout', 'motion'].map(x => this.index(x, c[x])); gl.uniform3i(u.uA, ...at(this.was)); gl.uniform3i(u.uB, ...at(this.choice)); gl.uniform1f(u.uFront, this.front); gl.uniform1fv(u.uK, Object.values(k)); gl.uniform1f(u.uSpin, this.spin); gl.uniform1f(u.uFlow, this.flow); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    if (name === 'trace') { gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); const hoop = this.choice.line === 'hoops', dots = this.choice.line === 'dots', N = hoop ? 150 : 4 * Math.round(mix(20, 180, k.threads)), M = hoop ? 4 * Math.round(mix(60, 200, k.threads)) : 420, u = bind(this.threads); tex(0, this.wave); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 1, gl.RED, gl.FLOAT, e.wave); gl.uniform1i(u.uWave, 0); gl.uniform3i(u.uFig, this.index('figure', this.morph < 1 ? this.was.figure : this.choice.figure), this.index('figure'), 0); gl.uniform1f(u.uMorph, this.morph); gl.uniform1f(u.uN, N); gl.uniform1f(u.uM, M); gl.uniform1i(u.uHoop, hoop ? 1 : 0); gl.uniform1f(u.uP, k.turns); gl.uniform1f(u.uQ, k.petals); gl.uniform1f(u.uWob, k.wobble * this.react); gl.uniform1f(u.uYaw, this.spin * mix(-.1, 1.1, k.spin)); gl.uniform1f(u.uLift, this.lift); gl.uniform1f(u.uSizeUp, .47);
      gl.uniform1f(u.uGain, mix(.12, .9, k.glow) * Math.sqrt(120 / N) * (hoop ? .8 : 1) * mix(DENSE[this.was.figure] ?? 1, DENSE[this.choice.figure] ?? 1, this.morph) ** (this.choice.line === 'threads' ? 1 : .4) * (dots ? 1.5 : 1)); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArraysInstanced(dots ? gl.POINTS : gl.LINE_STRIP, 0, M, N); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const d = bind(this.develop), notes = this.choice.notes === 'on'; tex(0, this.pic); tex(1, this.notes); if (notes) { this.write(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.sheet); } else if (this.noted) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); this.noted = notes; gl.uniform1i(d.uPic, 0); gl.uniform1i(d.uNotes, 1); this.sheen = mix(this.sheen ?? this.paper, this.paper, 1 - Math.exp(-(this.dt || 0) * 9)); gl.uniform1f(d.uPaper, this.sheen); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.activeTexture(gl.TEXTURE0); }
    if (name === 'two') { const u = bind(this.board), [gw, gh] = this.size, n = this.many(), V = this.views, t = this.time - this.opened, open = ease(t / .35), zoom = mix(1.5, .55, k.zoom); tex(0, this.cells); if (this.dirty) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, gw, gh, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.now); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); this.dirty = false; } gl.uniform1i(u.uBoard, 0); gl.uniform2f(u.uGrid, gw, gh); gl.uniform1i(u.uPanes, V.length); gl.uniform4fv(u.uRect, V.flatMap(v => v.b)); gl.uniform1iv(u.uKind, V.map(v => v.kind)); gl.uniform4fv(u.uCam, V.flatMap(v => [v.x + v.vx * t * 2 * k.speed, v.y + v.vy * t * 2 * k.speed, v.z * zoom * mix(1.7, 1, open) * (1 - .05 * e.hit * this.react) * (1 - .03 * t), (v.a + v.go * t) * 2 * k.tilt]));
      gl.uniform1i(u.uPieces, this.choice.piece === 'none' ? 0 : n); gl.uniform4fv(u.uPiece, this.men.flatMap(m => [m.x * gw, m.y * gh, m.s * gw * (1 + .18 * e.hit * this.react), (m.side ? 1 : -1) * (1 + (((m.a * .5) % TAU) + TAU) % TAU)])); gl.uniform1i(u.uCell, this.index('cell')); gl.uniform1i(u.uForm, this.index('piece')); gl.uniform1i(u.uDeep, this.deep); gl.uniform1f(u.uShare, this.share ?? .5); gl.uniform1f(u.uEdge, gw * .0032); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  }
};
self.Systems.PALETTES = PALETTES; self.Systems.SYSTEMS = SYSTEMS; self.Systems.RULES = RULES;
}
