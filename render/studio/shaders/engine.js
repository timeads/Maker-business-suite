/* Unwell shaders: pictures with nothing in them but arithmetic. For every dot of the
   screen, a small program works out one color from where the dot is, what time it is
   and what the sound is doing.

     const s = new Shaders(canvas, { seed: 7 });
     await s.piece('marble');  s.palette('Agate');  Object.assign(s.k, { bend: .6 });
     each frame:  s.hear(left, right, sampleRate, seconds);  s.draw();

   A piece is one entry in PIECES: its name, what its four knobs are called and where
   they start, and `code`, which answers

     vec4 piece(vec2 p)      // p: where the dot is, -1 to 1 along the short side
                             // gives back a color, and in the fourth place a height

   It can use the palette (uPal, tone, ramp), its knobs (K.x bend, K.y detail, K.z
   shine, K.w spread), the time (T), the sound (uSwell slow and low, uHit, uEar) and
   the noises in HEAD. The height is lit from the side afterwards, for the pieces
   with `lit`. `scale` is how much of the full size it is worked out at: the heavy ones
   are soft enough not to need all of it.
   The ways of doing it (warped noise, folded planes, marching along a ray) are common
   knowledge; every piece here was written for this studio. No clock and no random
   numbers but the seed's. */
{
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const dice = seed => { let r = seed >>> 0; return () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

/* ground, deep, middle, light, accent, brightest: the same six places as Systems */
const PALETTES = {
  Agate: ['#0c0806', '#6e2a10', '#c4835a', '#f1d9c4', '#4d7a62', '#fbfdf0'],
  'Coral ink': ['#2a2148', '#46608f', '#d75d57', '#f3ece0', '#a5333c', '#fcf8ef'],
  Lagoon: ['#04102e', '#1238d6', '#0fa3a3', '#c8f7d4', '#7a4bff', '#f4fbff'],
  Ember: ['#12040a', '#8f0d1c', '#ff6a1a', '#ffd9a0', '#7a3fb8', '#fff3e6'],
  Oil: ['#08070d', '#25206b', '#1aa6a6', '#f2c14e', '#e0457b', '#fdf6e3'],
  Porcelain: ['#0c1a3a', '#1f4fa8', '#7fa9dc', '#eef3f7', '#d9a441', '#ffffff'],
  Malachite: ['#02140f', '#06543f', '#1fa474', '#bfeccb', '#d7b45a', '#f6fff4'],
  Opal: ['#1b1a35', '#5d63b8', '#8fd3d1', '#f6dff0', '#ff9f8a', '#ffffff'],
  Dusk: ['#140a24', '#4a2470', '#e0567a', '#ffc58a', '#2f8fb0', '#fff4e4'],
  Moss: ['#0b120a', '#3a5a1e', '#9bb04a', '#eee9c0', '#d8643a', '#fffdf0'],
  Desert: ['#1c0f14', '#7d3524', '#d98f4e', '#f7dfae', '#3d6f8c', '#fff8e8'],
  Ultraviolet: ['#06010f', '#3a0ca3', '#b5179e', '#f7a8d8', '#22d3ee', '#fdf4ff'],
  Rust: ['#1a0f0a', '#a8401c', '#ebba74', '#f5dcb8', '#4f8f8a', '#fbeedd'],
  Candy: ['#2b0a2e', '#dd1068', '#ff9ac0', '#ffe3ee', '#0097b8', '#ffffff'],
  Ink: ['#060606', '#343434', '#858585', '#dadada', '#5a5a5a', '#ffffff'],
  Sunrise: ['#ff2a4d', '#ff6a1f', '#ffb27a', '#ffe9d6', '#4a7dff', '#fff8f0'],
  Periwinkle: ['#161d38', '#3a48a0', '#7d8cf0', '#cfdcff', '#5a4be0', '#f3f7ff'],
  Orchid: ['#5b2a86', '#e04fd0', '#ff9ad5', '#ffe0f2', '#7fb6ff', '#fff9fd'],
  Signal: ['#0a1cff', '#ff2f6d', '#ff5a24', '#ffd0dc', '#2aa8ff', '#fff2ee'],
  Beach: ['#0a6cff', '#5aa0ff', '#ffb0de', '#ffd21a', '#ffb300', '#fff6d8'],
  Teal: ['#03100f', '#06413d', '#12b39a', '#b9fff0', '#1f5cff', '#f2fffb'],
  Sage: ['#4d5f4c', '#8ba086', '#bccbb6', '#e6ece1', '#a9b77c', '#fafcf7'],
  Lava: ['#0b0606', '#7a1608', '#ff6a1c', '#ffd873', '#ff2f50', '#fffbe0'],
  Chrome: ['#101214', '#5d666b', '#a9b1b3', '#e2e6e7', '#7f8f96', '#ffffff'],
  Limeade: ['#0c2a2b', '#3f8f1d', '#9ae02a', '#dcefe6', '#a8c8e8', '#fbfff5'],
};
const FOLDS = { none: 'None', two: 'Left and right', four: 'Four ways', six: 'Kaleidoscope, 6', ten: 'Kaleidoscope, 10', turn: 'Kaleidoscope, turning' };

/* how one sits on the picture under it */
const HOWS = { bend: 'Bends it', color: 'Colors it', light: 'Lights it', screen: 'Glows over it', multiply: 'Inks over it', difference: 'Inverts it', darks: 'Fills its darks', lights: 'Fills its lights', cover: 'Covers it' };

/* ---------- what every piece can use ---------- */
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
#define TAU 6.2831853
#define T uT
#define K uK
uniform vec3 uPal[6],uEar;uniform vec4 uK;uniform float uT,uHit,uSwell,uPx;uniform vec2 uHalf,uAt,uTurn;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
uint mixup(uint n){n=(n^(n>>16))*2246822519u;n^=n>>13;n*=3266489917u;return n^(n>>16);}
uint seedOf(ivec2 i){return mixup(uint(i.x)*1597334677u^uint(i.y)*3812015801u);}
float hash(vec2 p){return float(seedOf(ivec2(floor(p)))>>8)/16777216.;}
vec2 hash2(ivec2 i){uint n=seedOf(i);return vec2(float(n&65535u),float(n>>16))/65535.;}
/* smooth noise, about -.7 to .7: a slope at every crossing of a grid, and a soft way from one to the next */
float noise(vec2 x){ivec2 i=ivec2(floor(x));vec2 f=fract(x),u=f*f*f*(f*(f*6.-15.)+10.);
#define G(a,b) dot(hash2(i+ivec2(a,b))*2.-1.,f-vec2(a,b))
return mix(mix(G(0,0),G(1,0),u.x),mix(G(0,1),G(1,1),u.x),u.y)*1.25;}
/* noise on top of finer noise: \`n\` layers, the last one fading in */
float cloud(vec2 p,float n){float s=0.,a=.5;for(int i=0;i<7;i++){float w=clamp(n-float(i),0.,1.);if(w<=0.)break;s+=a*w*noise(p);p=mat2(1.62,1.18,-1.18,1.62)*p+3.7;a*=.5;}return s*1.6;}
float puff(vec3 x){ivec3 i=ivec3(floor(x));vec3 f=fract(x);f=f*f*(3.-2.*f);
#define V(a,b,c) (float(mixup(uint(i.x+a)*1597334677u^uint(i.y+b)*3812015801u^uint(i.z+c)*2798796415u)>>8)/16777216.)
return mix(mix(mix(V(0,0,0),V(1,0,0),f.x),mix(V(0,1,0),V(1,1,0),f.x),f.y),mix(mix(V(0,0,1),V(1,0,1),f.x),mix(V(0,1,1),V(1,1,1),f.x),f.y),f.z);}
/* the palette from dark to light, and the palette going round and round */
vec3 tone(float x){x=clamp(x,0.,1.)*4.;vec3 c=mix(uPal[0],uPal[1],smoothstep(0.,1.,x));c=mix(c,uPal[2],smoothstep(1.,2.,x));c=mix(c,uPal[3],smoothstep(2.,3.,x));return mix(c,uPal[5],smoothstep(3.,4.,x));}
vec3 ramp(float x){x=fract(x)*6.;int i=int(x);return mix(uPal[i],uPal[(i+1)%6],smoothstep(0.,1.,fract(x)));}
/* colors mixed the way light mixes, so the middle of a gradient doesn't go muddy */
vec3 melt2(vec3 a,vec3 b,float x){return sqrt(mix(a*a,b*b,clamp(x,0.,1.)));}
vec3 soft(float x){x=clamp(x,0.,1.)*4.;vec3 c=melt2(uPal[0],uPal[1],smoothstep(0.,1.,x));c=melt2(c,uPal[2],smoothstep(1.,2.,x));c=melt2(c,uPal[3],smoothstep(2.,3.,x));return melt2(c,uPal[5],smoothstep(3.,4.,x));}
/* the grain on every gradient: the same specks at any size, new ones twelve times a second */
vec4 grain(vec3 c,vec2 p){float n=hash(p*330.+floor(T*9.)*vec2(17.,31.)+4000.)+hash(p*330.+floor(T*9.)*vec2(23.,-13.)+9000.)-1.;return vec4(clamp(c+n*K.z*K.z*.42*(.35+.65*sqrt(max(0.,1.-abs(dot(c,vec3(.33))*2.-1.)))),0.,1.),0);}
float blend(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
`;

const PIECES = {
  /* noise whose place is moved by noise, whose place is moved by noise */
  marble: { name: 'Marble', about: 'Noise that bends noise, polished like a cut stone', palette: 'Agate', sounds: 'motorway', lit: 1, scale: .85, knobs: { bend: ['Folds', 55], detail: ['Fine veins', 65], shine: ['Relief', 36], spread: ['Accent color', 50] }, code: `
vec4 piece(vec2 p){float n=mix(1.6,6.2,K.y),b=mix(.4,2.7,K.x)+.35*uSwell,t=T*.045;p=p*.5+uAt;
vec2 q=vec2(cloud(p+vec2(t,-t*.7),2.2),cloud(p*1.13+vec2(7.3-t*.8,2.1),2.2));
vec2 r=vec2(cloud(p*1.05+b*q+vec2(1.7,t*1.4),min(n,3.2)),cloud(p*1.05+b*q.yx*vec2(1,-1)+vec2(8.3-t,2.8),min(n,3.2)));
vec2 y=p*1.15+b*1.15*r;float big=cloud(y,2.),f=big+cloud(y*3.4+vec2(big*2.,3.),max(n-2.,.6))*.42*(.5+K.y),l=length(q)*1.6;
vec3 c=mix(uPal[1],uPal[2],smoothstep(-.42,.22,f+.5*r.x));
c=mix(c,uPal[3],smoothstep(.12,.72,l+f*.8-.12));
float a=.95-.95*K.w,g=smoothstep(a-.16,a+.26,.5+r.y*1.1+.45*q.x);vec3 z=mix(uPal[4]*.28,uPal[4],smoothstep(-.5,.02,f));z=mix(z,mix(uPal[4],uPal[5],.8),smoothstep(-.02,.55,f+.25*l));c=mix(c,z,g);
c=mix(uPal[0],c,smoothstep(-.6,-.02,big+.75*q.y+.3*f+.2));c=mix(c,uPal[5],.8*smoothstep(.34,.8,f+.35*r.y)*(.8+.35*uEar.y));
/* a dark seam where two bodies of color meet */c*=1.-.5*exp(-abs(g-.5)*9.)*smoothstep(.0,.3,g)*smoothstep(1.,.7,g);
return vec4(c,big*.16+f*.11);}` },

  /* two waters on one sheet: a soft one that spreads, and ink that is carried through it */
  wash: { name: 'Ink wash', about: 'Soft color soaking into paper, with ink curling through it', palette: 'Coral ink', sounds: 'goodnerves', scale: .85, knobs: { bend: ['Curl', 50], detail: ['Fine edges', 55], shine: ['Ink', 50], spread: ['Color wash', 42] }, code: `
vec4 piece(vec2 p){float n=mix(2.,6.5,K.y),b=mix(.5,2.6,K.x)+.35*uSwell,t=T*.05;p=p*.72+uAt;
vec2 q=vec2(cloud(p*.8+vec2(t,t*.4),2.5),cloud(p*.8+vec2(4.7-t*.6,8.1),2.5)),r=vec2(cloud(p*1.3+b*1.3*q+vec2(1.7,9.2+t),min(n,4.)),cloud(p*1.3+b*1.3*q+vec2(8.3-t,2.8),min(n,4.)));
float a=cloud(p*.75+.55*q+vec2(3.1,t*.8),3.)+.1*r.x,f=cloud(p*1.25+b*r+vec2(t*.7,5.),n),m=cloud(p*.62+.5*q+vec2(9.4,1.2-t),2.);
/* the soft water */float w=smoothstep(.36-.8*K.w,1.12-.8*K.w,a*1.1+.3)*(1.-.12*f);vec3 c=mix(uPal[3],mix(uPal[2],uPal[3],.12),w);c=mix(c,uPal[5],.35*smoothstep(.1,-.5,a));
/* the ink: where there is any, how thick it lies, and the thin dark line it leaves where it dried */
float here=smoothstep(.4-.62*K.z,.86-.62*K.z,m+.62*r.y+.14),d=here*smoothstep(-.42,.5,f+.35*r.x),e=here*exp(-abs(f-.06)*34.)*.4+exp(-abs(here-.3)*20.)*smoothstep(.0,.25,here)*.3;d=clamp(d*(1.05+.25*uHit)+e*(.6+.5*uEar.z),0.,1.);
vec3 ink=mix(mix(uPal[1],uPal[4],w*.55),uPal[0],smoothstep(.42,1.,d));c=mix(c,c*mix(vec3(1),ink,.35),d);c=mix(c,ink,d*.86);
/* deep color where the ink held the wash in */c=mix(c,uPal[4],smoothstep(.1,.5,q.x*r.x*3.)*w*(1.-d)*.8);
c*=1.+.025*noise(p*150.)+.018*noise(p*61.);return vec4(c,0);}` },

  /* the same field cut into sheets, each throwing a shadow on the one below */
  paper: { name: 'Cut paper', about: 'Sheets of colored paper, cut along the noise and stacked', palette: 'Oil', sounds: 'elbow', scale: 1, knobs: { bend: ['Folds', 40], detail: ['Sheets', 45], shine: ['Shadow', 60], spread: ['Color order', 20] }, code: `
float field(vec2 p){float t=T*.045,b=mix(.2,2.2,K.x)+.3*uSwell;vec2 q=vec2(cloud(p+t,2.),cloud(p*1.1+vec2(5.1,9.2)-t,2.));return cloud(p*.9+b*q+vec2(t*.6,3.),2.3);}
vec4 piece(vec2 p){float n=floor(mix(4.,15.,K.y)),e=.004;p=p*.75+uAt;float f=field(p),m=f*n*.62+n*.5+.15*uSwell;vec2 g=vec2(field(p+vec2(e,0)),field(p+vec2(0,e)))-f;g=g/e*n*.62;float s=max(length(g),.35),i=floor(m),x=fract(m),px=uPx*.75*s;
/* how far, on the page, to the edge of the sheet above and of the one below */
float up=(1.-x)/s,dn=x/s,far=mix(.03,.13,K.z);vec2 d=g/s;float side=.55+.45*dot(d,normalize(vec2(-.6,.8)));
#define SHEET(j) uPal[int(mod((j)*floor(1.+K.w*4.99)+(j)*(j)*step(.5,K.w)+60.,6.))]
vec3 c=SHEET(i);float grain=noise(p*140.)*.5+noise(p*61.+i*9.);c*=1.+.045*grain;
c*=1.-K.z*.85*side*exp(-up/far*2.2);c+=.1*K.z*(1.-side*.6)*smoothstep(uPx*3.,0.,dn);
c=mix(c,SHEET(i+1.),smoothstep(1.-px,1.,x)*.5);c*=1.+.06*uHit*hash(vec2(i,3));return vec4(c,0);}` },

  /* cloth: each wave is bent by the ones before it */
  silk: { name: 'Silk', about: 'Waves that bend the next waves, hung like satin', palette: 'Dusk', sounds: 'latebus', lit: 1, scale: .85, knobs: { bend: ['Folds', 50], detail: ['Creases', 40], shine: ['Sheen', 65], spread: ['Colors', 40] }, code: `
vec4 piece(vec2 p){p=rot(.5)*p*1.25+uAt*.3;float t=T*.22,b=mix(.35,1.15,K.x)+.16*uSwell,n=mix(3.,8.,K.y);vec2 z=p;float h=0.;
for(int i=1;i<9;i++){float k=float(i),w=clamp(n-k+1.,0.,1.);if(w<=0.)break;z+=w*b/k*vec2(sin(k*z.y*1.15+t*(.7+.13*k)+k*1.9+uAt.x),cos(k*z.x*.95-t*(.5+.17*k)+k*2.7+uAt.y));h+=w*sin(z.x*1.4+z.y*k*.5)/k;}
float f=.5+.5*sin(z.x*1.3+z.y*.9);vec3 c=mix(uPal[0],uPal[1],smoothstep(-.12,.34,f));c=mix(c,uPal[2],smoothstep(.22,.68,f));c=mix(c,uPal[3],smoothstep(.62,.98,f));
float g=.5+.5*sin(z.y*1.1-z.x*.4+1.3);c=mix(c,mix(uPal[4],uPal[3],f*.5),smoothstep(1.05-K.w,1.6-K.w,g+.2*f));
return vec4(c*(.86+.18*h),(f*.6+h*.18)*.42);}` },

  /* drops that run together, worked out by walking along a line of sight until something is touched */
  mercury: { name: 'Mercury', about: 'Drops of liquid metal that run together and mirror the room', palette: 'Porcelain', sounds: 'forklift', scale: 1, knobs: { bend: ['Stickiness', 50], detail: ['Drops', 55], shine: ['Mirror', 75], spread: ['Colors', 45] }, code: `
float body(vec3 q){float d=9.,k=mix(.06,.75,K.x),n=mix(2.,10.,K.y);for(int i=0;i<10;i++){float j=float(i),w=clamp(n-j,0.,1.);if(w<=0.)break;vec3 a=vec3(.31,.23,.37)*(1.+.21*j)*T*.55+j*vec3(1.7,2.9,4.1)+uAt.xyx;vec3 c=vec3(sin(a.x)*.68,cos(a.y)*.72,sin(a.z)*.5);d=blend(d,length(q-c)-(.2+.13*sin(j*2.4+1.)+.05*uSwell)*w,k);}
return d+.012*(uHit*.9+.25)*sin(q.x*9.+T*2.)*sin(q.y*8.-T*1.6)*sin(q.z*9.);}
vec3 room(vec3 d){float v=d.y+.22*sin(d.x*3.+T*.2)+.12*sin(d.z*5.);vec3 c=mix(uPal[0],uPal[1],smoothstep(-.9,.0,v));c=mix(c,uPal[2],smoothstep(-.02,.1,v)*.9);c=mix(c,uPal[3],smoothstep(.12,.55,v));c=mix(c,uPal[4],K.w*smoothstep(.25,.95,sin(d.x*2.6+d.y*1.7+1.)));
/* two long lamps */c=mix(c,uPal[5],smoothstep(.09,.05,abs(d.x-.45+.2*d.y))*smoothstep(-.1,.3,d.y)+smoothstep(.06,.03,abs(d.x+.62))*smoothstep(.8,.2,abs(d.y-.2)));return c;}
vec4 piece(vec2 p){mat2 a=rot(uTurn.x+.12*sin(T*.13)),b=rot(uTurn.y);vec3 o=vec3(0,0,3.1),d=normalize(vec3(p*.62,-1.75));o.yz=b*o.yz;d.yz=b*d.yz;o.xz=a*o.xz;d.xz=a*d.xz;
float l=length(p),t=1.2,h=1.,near=9.;for(int i=0;i<64;i++){h=body(o+d*t);near=min(near,h/t);if(h<.0012*t||t>5.2)break;t+=h*.92;}
vec3 g=mix(uPal[1],uPal[0],smoothstep(.0,1.5,l+.25*noise(p*1.3+T*.05)));g+=uPal[2]*.16*exp(-near*26.);if(h>.006*t)return vec4(g,0);
vec3 q=o+d*t;const vec2 e=vec2(1,-1);float s=.003;vec3 n=normalize(e.xyy*body(q+e.xyy*s)+e.yyx*body(q+e.yyx*s)+e.yxy*body(q+e.yxy*s)+e.xxx*body(q+e.xxx*s));
vec3 r=reflect(d,n);float f=pow(1.-max(dot(n,-d),0.),4.),ao=clamp(body(q+n*.16)/.16,.25,1.);
vec3 c=mix(mix(uPal[1],uPal[2],.5+.5*n.y),room(r),mix(.3,1.,K.z))*mix(.55,1.,ao);c=mix(c,uPal[5],f*.55);return vec4(mix(c,g,smoothstep(.002*t,.006*t,h)),0);}` },

  /* every dot belongs to the nearest seed; the walls are where two are as near */
  cells: { name: 'Geode', about: 'Stones packed edge to edge, banded from the wall inward', palette: 'Malachite', sounds: 'hiccup', lit: 1, scale: .85, knobs: { bend: ['Wobble', 40], detail: ['How many', 35], shine: ['Relief', 50], spread: ['Bands', 45] }, code: `
vec2 seedAt(ivec2 i){vec2 h=hash2(i);return .5+.42*sin(T*(.16+.14*h.x)+TAU*h);}
vec4 piece(vec2 p){float n=mix(1.1,5.5,K.y*K.y);vec2 x=p*n+uAt;x+=mix(0.,.5,K.x)*vec2(cloud(x*1.4+T*.05,3.),cloud(x*1.4+9.-T*.04,3.));ivec2 i=ivec2(floor(x)),id=i;vec2 f=fract(x),to=vec2(0);float near=9.;
for(int b=-1;b<2;b++)for(int a=-1;a<2;a++){ivec2 c=ivec2(a,b);vec2 r=vec2(c)+seedAt(i+c)-f;float d=dot(r,r);if(d<near){near=d;to=r;id=i+c;}}
float wall=9.;for(int b=-2;b<3;b++)for(int a=-2;a<3;a++){ivec2 c=id-i+ivec2(a,b);vec2 r=vec2(c)+seedAt(i+c)-f;if(dot(r-to,r-to)>1e-4)wall=blend(wall,dot(.5*(to+r),normalize(r-to)),.12);}
float h=hash(vec2(id)+.5),d=max(wall,0.),m=mix(2.,16.,K.w),v=.12*noise(x*5.+h*40.)*smoothstep(0.,.2,d),y=(d+v*.5)*m-T*.05*(1.+h)+h*6.;
vec3 c=mix(ramp(floor(y)/6.+h),ramp(floor(y+1.)/6.+h),smoothstep(.35,1.,fract(y)));c=mix(c,tone(.25+d*1.6),.35);c*=.94+.12*sin(y*TAU*2.);
c=mix(c,uPal[5],.7*smoothstep(.34,.6,d+.12*uEar.x*h));c=mix(uPal[0],c,smoothstep(.012,.05+uPx*n,wall));c+=uPal[4]*.35*uHit*exp(-d*22.)*step(.5,h);
return vec4(c,sqrt(clamp(d,0.,.5))*.42/n*1.6);}` },

  /* square a number, add another, again and again; color by how it got away */
  coral: { name: 'Coral', about: 'A Julia set that keeps turning into the next one', palette: 'Opal', sounds: 'firstlight', scale: 1, knobs: { bend: ['Which one', 30], detail: ['Depth', 55], shine: ['Glow', 50], spread: ['Bands', 40] }, code: `
vec4 one(vec2 p){float a=TAU*K.x+T*.035+uAt.x*.3,r=.7885-.02*uSwell+.012*sin(T*.21);vec2 c=r*vec2(cos(a),sin(a)),z=rot(T*.02)*p*1.12,w=vec2(1,0);float i=0.,m=9.,q=9.,N=mix(24.,150.,K.y),l=0.;
for(;i<N;i++){w=2.*vec2(z.x*w.x-z.y*w.y,z.x*w.y+z.y*w.x);z=vec2(z.x*z.x-z.y*z.y,2.*z.x*z.y)+c;l=dot(z,z);m=min(m,abs(z.x+.3*sin(i)));q=min(q,l);if(l>400.)break;}
float s=i-log2(log2(max(l,2.)))+3.,e=l>400.?.5*sqrt(l/dot(w,w))*log(l):0.;
vec3 k=l>400.?ramp(s*mix(.008,.07,K.w)-T*.02):mix(uPal[0],mix(uPal[1],uPal[4],sqrt(q)),.55);k=mix(k,uPal[3],.55*exp(-m*9.));k=mix(uPal[0],k,l>400.?clamp(.25+pow(e*36.,.35),0.,1.):1.);
k+=uPal[5]*K.z*(.55+.5*uEar.z)*exp(-e*90.)*step(400.,l);return vec4(k,0);}
vec4 piece(vec2 p){float e=uPx*.25;return .25*(one(p+vec2(e,e*3.)*.5)+one(p+vec2(-e*3.,e)*.5)+one(p+vec2(e*3.,-e)*.5)+one(p-vec2(e,e*3.)*.5));}` },

  /* fold the page, turn it inside out through a circle, and do it again */
  filigree: { name: 'Filigree', about: 'The page folded and turned inside out, over and over, till it glows like wire', palette: 'Ember', sounds: 'undergrowth', scale: 1, knobs: { bend: ['Pattern', 45], detail: ['Fine lines', 25], shine: ['Glow', 42], spread: ['Colors', 55] }, code: `
vec4 one(vec2 p){vec2 z=rot(T*.03)*p*.8+.14*sin(uAt+T*.05),c=vec2(mix(.6,1.,K.x)+.03*sin(T*.09)+.02*uSwell,mix(.42,.78,fract(K.x*2.3))+.03*cos(T*.07));float g=1.,thin=mix(.0012,.0075,K.z)*(1.+.25*uHit),far=0.;int n=int(mix(4.,11.,K.y));vec3 k=vec3(0);
/* after each fold, how near the dot is to an axis or to a circle, measured back on the unfolded page */
for(int i=0;i<n;i++){float d=clamp(dot(z,z),.004,5.);z=abs(z)/d-c;g/=d;float l=min(min(abs(z.x),abs(z.y)),abs(length(z)-.55))/g,w=thin/(l+thin*.6);w*=w;float j=float(i)/float(n);vec3 q=mix(uPal[2],uPal[1],j);q=mix(q,uPal[4],K.w*step(.5,fract(float(i)*.38+.1)));k+=q*w*(1.-.55*j);far+=exp(-6.*abs(dot(z,z)-.6));}
k=k*.62+uPal[1]*far*.05;k=uPal[0]+k*(.85+.25*uEar.y);return vec4(mix(k,uPal[5],smoothstep(1.,3.2,k.r+k.g+k.b-.9)*.85),0);}
vec4 piece(vec2 p){float e=uPx*.25;return .5*(one(p+vec2(e,-e))+one(p-vec2(e,-e)));}` },

  /* the surface where three waves cancel, and a way through it */
  cavern: { name: 'Cavern', about: 'A flight through a lattice that never ends', palette: 'Lagoon', sounds: 'halogen', scale: .85, knobs: { bend: ['Twist', 35], detail: ['Thickness', 40], shine: ['Wet', 55], spread: ['Lights', 55] }, code: `
vec3 way(float z){return vec3(sin(z*.31)*.9+uAt.x,cos(z*.23)*.8+uAt.y,z);}
float body(vec3 q){q.xy=rot((K.x-.35)*q.z*.35)*q.xy;float g=dot(sin(q*2.6),cos(q.yzx*2.6))+.18*sin(q.x*7.1+T*.3)*sin(q.y*6.7)*sin(q.z*7.3);float hall=.42-length(q.xy-rot((K.x-.35)*q.z*.35)*way(q.z).xy);return max((abs(g)-mix(.12,.95,K.y)-.1*uSwell)*.25,hall);}
vec4 piece(vec2 p){float z=T*.7;vec3 o=way(z),f=normalize(way(z+1.2)-o),r=normalize(cross(vec3(0,1,0),f)),u=cross(f,r);p=rot(.25*sin(T*.11)+uTurn.x)*p;vec3 d=normalize(p.x*r+p.y*u+f*1.15);
float t=.05,h=0.,g=0.;for(int i=0;i<88;i++){vec3 q=o+d*t;h=body(q);g+=exp(-h*9.)*.018;if(h<.0012*t||t>13.)break;t+=h*.85;}
vec3 q=o+d*t;const vec2 e=vec2(1,-1);float s=.004*max(1.,t*.4);vec3 n=normalize(e.xyy*body(q+e.xyy*s)+e.yyx*body(q+e.yyx*s)+e.yxy*body(q+e.yxy*s)+e.xxx*body(q+e.xxx*s));
float fog=1.-exp(-t*.22),v=.5+.5*sin(q.z*.55+q.x*.7),l=max(dot(n,normalize(vec3(.4,.8,-.4))),0.),ao=clamp(body(q+n*.2)/.05,.15,1.);
vec3 k=mix(uPal[1],uPal[2],v)*(.18+.75*l)+uPal[3]*.3*pow(clamp(1.+dot(n,d),0.,1.),3.);float a=pow(max(dot(reflect(d,n),-d),0.),18.);k+=uPal[5]*K.z*a*.8;k*=ao;
/* lamps every few steps along the way, lit in turn by the sound */
float seg=floor(q.z/3.+.5),lamp=exp(-1.6*length(q-way(seg*3.)));k+=mix(uPal[4],uPal[2],hash(vec2(seg,1)))*lamp*K.w*2.6*(.6+.9*(mod(seg,2.)<.5?uEar.x:uEar.y));
vec3 far=mix(uPal[0],mix(uPal[1],uPal[4],.3),.35+.2*uSwell);k=mix(k,far,fog*fog);return vec4(k+g*uPal[4]*.5*K.w,0);}` },

  /* a landscape: walk along the line of sight until it is under the sand */
  dunes: { name: 'Dunes', about: 'Sand under a low sun, always moving on', palette: 'Desert', sounds: 'saltwater', scale: .8, knobs: { bend: ['Height', 50], detail: ['Ripples', 50], shine: ['Low sun', 55], spread: ['Haze', 45] }, code: `
float land(vec2 x,float fine){x+=uAt*3.;float w=noise(x*.32)*2.6+noise(x*.13+4.)*3.;float a=x.x*.62+x.y*.38+w,s=fract(a/TAU);/* a long slope up to the crest and a short one down */s=s<.68?smoothstep(0.,1.,s/.68)*.5+.5*(s/.68)*(s/.68):pow(1.-(s-.68)/.32,1.5);
float h=s*(.75+.5*noise(x*.21+9.))+.35*noise(x*.4);h*=mix(.35,1.15,K.x);if(fine>0.)h+=fine*.011*K.y*sin(x.x*21.+x.y*9.+6.*noise(x*1.3)+w*2.);return h+.03*uSwell*sin(x.x*.8-T*1.4);}
vec4 piece(vec2 p){float z=T*.35;vec3 o=vec3(z*.5,1.75+mix(0.,.35,K.x)-uTurn.y,z),d=normalize(vec3(p.x,p.y-.34,1.45));d.xz=rot(.2*sin(T*.03)+uTurn.x)*d.xz;vec3 sun=normalize(vec3(-.75,mix(.62,.16,K.z),.85));
float up=max(d.y,0.),sd=max(dot(d,sun),0.);vec3 sky=mix(mix(uPal[3],uPal[2],.35),mix(uPal[4],uPal[0],.25),smoothstep(0.,.55,up));sky=mix(sky,uPal[5],smoothstep(.9975,.9985,sd)+.45*pow(sd,40.)+.2*uSwell*pow(sd,9.));
if(o.y+d.y*22.>1.9&&d.y>0.02)return vec4(sky,0);float t=.4,was=0.,h=1.,e;for(int i=0;i<72;i++){vec3 q=o+d*t;e=h;h=q.y-land(q.xz,0.);if(h<.002*t||t>24.)break;was=t;t+=max(h*.5,.012*t);}
if(h<0.){float a=was,b=t;for(int i=0;i<5;i++){float m=(a+b)*.5;vec3 q=o+d*m;if(q.y<land(q.xz,0.))b=m;else a=m;}t=b;}if(t>23.5)return vec4(mix(sky,mix(uPal[3],uPal[2],.35),.5),0);
vec3 q=o+d*t;float s=.006+.0025*t,fine=exp(-t*.22);vec2 g=vec2(land(q.xz+vec2(s,0),fine)-land(q.xz-vec2(s,0),fine),land(q.xz+vec2(0,s),fine)-land(q.xz-vec2(0,s),fine))/(2.*s);vec3 n=normalize(vec3(-g.x,1,-g.y));
float l=dot(n,sun),sh=1.;for(float k=.08;k<1.6;k*=1.55){vec3 y=q+sun*k;sh=min(sh,.5+(y.y-land(y.xz,0.))*5./k*.35);}l=max(l,0.)*clamp(sh,0.,1.);
vec3 k=mix(mix(uPal[0],uPal[1],.6),uPal[2],smoothstep(.02,.5,l));k=mix(k,uPal[3],smoothstep(.45,.95,l));k+=mix(uPal[4],uPal[1],.4)*.16*max(n.y,0.)*(1.-l);k+=uPal[5]*.35*(.5+.6*uEar.z)*pow(max(dot(reflect(d,n),sun),0.),14.)*l*step(.55,hash(floor(q.xz*220.)));
return vec4(mix(k,mix(uPal[3],uPal[2],.35),(1.-exp(-t*t*.0022*mix(.3,3.5,K.w)))*.95),0);}` },

  /* smoke: the line of sight adds up what it passes through */
  nebula: { name: 'Nebula', about: 'Glowing smoke with a light somewhere inside it', palette: 'Ultraviolet', sounds: 'cloudline', scale: .6, knobs: { bend: ['Swirl', 45], detail: ['Wisps', 55], shine: ['Inner light', 55], spread: ['Colors', 50] }, code: `
float smoke(vec3 q){q.xz=rot(K.x*1.6*q.y+T*.04)*q.xz;q+=uAt.xyx;float n=mix(2.,4.,K.y),s=0.,a=.55;vec3 y=q*1.75+vec3(0,T*.08,0);for(int i=0;i<4;i++){float w=clamp(n-float(i),0.,1.);if(w<=0.)break;s+=a*w*puff(y);y=y.zxy*2.03+1.7;a*=.5;}return s;}
vec4 piece(vec2 p){vec3 o=vec3(0,0,-2.6),d=normalize(vec3(p,1.7));mat2 m=rot(uTurn.x+T*.025);d.yz=rot(uTurn.y)*d.yz;o.yz=rot(uTurn.y)*o.yz;o.xz=m*o.xz;d.xz=m*d.xz;vec3 lamp=.55*vec3(sin(T*.23),cos(T*.17)*.8,sin(T*.13)),k=vec3(0);float see=1.,t=.9+.11*hash(gl_FragCoord.xy);
for(int i=0;i<34;i++){vec3 q=o+d*t;float r=length(q),v=smoothstep(.5,.78,smoke(q)+.24-r*.2);if(v>.01){float l=length(q-lamp),g=exp(-l*1.7)*(1.25*K.z+.7*uSwell+.3*uHit);vec3 c=mix(uPal[1],uPal[2],smoothstep(.1,.8,v));c=mix(c,uPal[4],K.w*smoothstep(-.3,.7,sin(q.y*2.2+q.x*1.4+uAt.x)));c=c*(.55+.75*v)+mix(uPal[3],uPal[5],g)*g*1.4;float a=1.-exp(-v*.62);k+=see*a*c*.9;see*=1.-a;if(see<.03)break;}t+=.105;}
/* a few far stars */vec2 s=d.xy/d.z*46.+uAt*9.;float h=hash(s),w=.5+.5*sin(T*1.1+h*90.);k+=see*(uPal[0]*.8+uPal[5]*step(.985,h)*smoothstep(.22,.0,length(fract(s)-.5))*(.4+.6*w));return vec4(k,0);}` },

  /* light bent by water bunches up where neighboring rays cross: one over how much the page was stretched */
  pool: { name: 'Pool', about: 'Sunlight on the floor of a pool', palette: 'Lagoon', sounds: 'deckchair', scale: .85, knobs: { bend: ['Choppy', 50], detail: ['Small waves', 50], shine: ['Sunlight', 60], spread: ['Tiles', 0] }, code: `
vec4 piece(vec2 p){vec2 x=p*2.6+uAt,y=x+.5*vec2(noise(x*.5+T*.07),noise(x*.5+7.-T*.06)),s=vec2(0);float a=1.,b=0.,c=1.,D=mix(.3,.95,K.x)+.12*uSwell;int n=int(mix(6.,16.,K.y));
for(int i=0;i<n;i++){float k=float(i),w=1.5+.55*k,g=k*2.399+.6*sin(k*4.1);vec2 v=w*vec2(cos(g),sin(g));float h=D*.62/pow(w,1.62),f=dot(v,y)+T*(.5+.3*sqrt(w))*(mod(k,2.)<.5?1.:-1.)+k*1.7;
s-=h*v*sin(f);float q=-h*cos(f);a+=q*v.x*v.x;b+=q*v.x*v.y;c+=q*v.y*v.y;if(i%3==2)y+=s*.22;}
float d=abs(a*c-b*b),l=.13/(d+.09);l=.75*l+.45*l*l;vec2 q=x*.9+s*.55;vec3 k=mix(uPal[1],uPal[2],.5+.32*sin(q.x*.35+q.y*.5)+.2*noise(q*.7));k=mix(k,uPal[0],.12+.4*smoothstep(.2,1.4,length(p)/length(uHalf)*1.3));
if(K.w>.02){vec2 t=abs(fract(q*1.6)-.5);float e=max(t.x,t.y);k*=1.+.3*K.w*(hash(q*1.6)-.5);k=mix(k,mix(uPal[3],k,.35),K.w*smoothstep(.455-uPx*3.,.47,e));}
k+=mix(uPal[2],uPal[3],clamp(l,0.,1.))*l*mix(.2,.85,K.z)*(.85+.2*uEar.y);return vec4(mix(k,uPal[5],clamp((l-.7)*.9*K.z,0.,.9)),0);}` },

  /* rings from a few places, added up */
  rings: { name: 'Interference', about: 'Rings from a few moving places, crossing each other', palette: 'Ink', sounds: 'strobe', scale: 1, knobs: { bend: ['Places', 35], detail: ['How fine', 45], shine: ['Hard edge', 80], spread: ['Colors', 0] }, code: `
vec4 one(vec2 p){float n=mix(2.,8.,K.x),k=mix(9.,52.,K.y),s=0.,m=0.;for(int i=0;i<8;i++){float j=float(i),w=clamp(n-j,0.,1.);if(w<=0.)break;vec2 c=vec2(sin(T*(.09+.017*j)+j*2.4+uAt.x),cos(T*(.07+.021*j)+j*1.7+uAt.y))*(.35+.12*j);float d=length(p-c);s+=w*sin(d*k-T*1.1*(j<1.?1.:.6)+uSwell*1.6);m+=w;}
s/=sqrt(m);float e=mix(1.2,uPx*k*1.4,pow(K.z,.35)),v=smoothstep(-e,e,s);vec3 c=mix(uPal[0],uPal[5],v),z=mix(ramp(.5+.17*s+T*.01),ramp(.1+.21*s+.25*length(p)),v);return vec4(mix(c,z,smoothstep(0.,.6,K.w)),0);}
vec4 piece(vec2 p){float e=uPx*.25;return .5*(one(p+vec2(e,-e))+one(p-vec2(e,-e)));}` },

  /* curtains: under every line a glow that falls off quickly, above it one that falls off slowly */
  aurora: { name: 'Aurora', about: 'Curtains of light over still water', palette: 'Malachite', sounds: 'paperboats', scale: .8, knobs: { bend: ['Sway', 50], detail: ['Rays', 55], shine: ['Brightness', 55], spread: ['Colors', 50] }, code: `
vec4 piece(vec2 p){float sea=-uHalf.y*.52,wet=step(p.y,sea),y=p.y;vec2 x=p;if(wet>.5){float d=sea-y;x.y=sea+d*1.25;x.x+=(.02+.05*d)*noise(vec2(p.x*3.,d*26./(d+.25)-T*.5));}
vec3 k=mix(mix(uPal[0],uPal[1],.35),uPal[0]*.75,clamp((x.y-sea)/uHalf.y*.8,0.,1.));vec2 s=x*30.+uAt*7.;float h=hash(s);k+=uPal[5]*step(.975,h)*smoothstep(.2,.02,length(fract(s)-.5))*(.3+.4*sin(T+h*80.)*sin(T*.7+h*80.));
for(int i=0;i<5;i++){float j=float(i),t=T*(.1+.02*j),a=mix(.1,.75,K.x),c=sea+.24*uHalf.y+.17*uHalf.y*j+a*(cloud(vec2(x.x*.7+j*3.1+uAt.x,t+j),2.))*(1.+.3*uSwell)+.05*sin(x.x*3.+t*5.+j),d=x.y-c,r=noise(vec2(x.x*mix(4.,22.,K.y)+4.*cloud(vec2(x.x*1.6,t*2.+j),2.),t*2.5+j*7.)),l=d>0.?exp(-d/uHalf.y*mix(5.5,3.,.5+r)):exp(d*30.);
l*=(.45+.75*smoothstep(-.4,.5,r))*(.35+.65*smoothstep(-.5,.4,noise(vec2(x.x*.9-t,j*5.+t*.6))))*(.75+.5*(i%3==0?uEar.x:i%3==1?uEar.y:uEar.z));vec3 q=mix(uPal[2],mix(uPal[2],uPal[4],K.w),smoothstep(0.,.55*uHalf.y,d));q=mix(q,uPal[3],exp(-abs(d)*14.)*.6);k+=q*l*mix(.25,.95,K.z)*(1.-.09*j);}
/* hills */float hill=sea+.05*uHalf.y+.13*cloud(vec2(x.x*1.4+uAt.y,2.),4.);k=mix(k,uPal[0]*.45,smoothstep(uPx,-uPx,x.y-hill));if(wet>.5)k=mix(k*.62,uPal[1]*.5,.12);return vec4(k,0);}` },

  /* a photo or a film with its places moved in the same way as the marble's */
  /* ---- gradients: soft color, meant to go over, under and through a picture ---- */
  mesh: { name: 'Mesh', about: 'Six soft colors drifting into each other', gradient: 1, palette: 'Orchid', sounds: 'cloudline', scale: 1, knobs: { bend: ['Warp', 50], detail: ['Softness', 66], shine: ['Grain', 38], spread: ['Accent color', 45] }, code: `
vec4 piece(vec2 p){vec2 x=p+mix(.05,.75,K.x)*vec2(noise(p*.9+uAt+T*.05),noise(p*.9-uAt.yx-T*.04));vec3 s=vec3(0);float w=0.,g=mix(9.,1.6,K.y);
for(int i=0;i<6;i++){float j=float(i);vec2 c=vec2(sin(j*2.4+uAt.x+T*(.09+.013*j)),cos(j*1.7+uAt.y+T*(.075+.017*j)))*vec2(.3+.75*uHalf.x,.3+.75*uHalf.y)*(.62+.1*uSwell);float k=(i==4?.25+1.3*K.w:i==0?.8:1.)*exp(-dot(x-c,x-c)*g)+1e-5;s+=uPal[i]*uPal[i]*k;w+=k;}
return grain(sqrt(s/w)*(1.+.08*uSwell),p);}` },
  fan: { name: 'Pinched fan', about: 'Colors pulled to one point, sharp there and soft everywhere else', gradient: 1, palette: 'Signal', sounds: 'motorway', scale: 1, knobs: { bend: ['Curl', 55], detail: ['Softness', 42], shine: ['Grain', 38], spread: ['Blades', 35] }, code: `
vec4 piece(vec2 p){vec2 c=vec2(sin(uAt.x*3.),cos(uAt.y*2.))*.42*uHalf+.1*vec2(sin(T*.21),cos(T*.17));vec2 d=p-c;float r=length(d)+1e-4,a=atan(d.y,d.x)/TAU+uAt.x+T*.012;a+=(K.x-.2)*.2*log(r+.1)+.05*sin(r*2.-T*.3);a+=.075*sin(TAU*a+uAt.y)+.035*sin(TAU*2.*a+uAt.x*2.);
float n=floor(3.+K.w*5.5),x=a*n,i=floor(x),f=x-i,z=TAU*a;i=mod(i,n);float e=mix(.05,.75,K.y)*(.25+.9*smoothstep(0.,1.4,r));
/* each blade starts with an edge and melts into the next */
float A=hash(vec2(mod(i,n)+3.,floor(uAt.x*9.)+50.)),B=hash(vec2(mod(i+1.,n)+3.,floor(uAt.x*9.)+50.)),L=hash(vec2(mod(i-1.,n)+3.,floor(uAt.x*9.)+50.));A=fract(A*.3+mod(i,3.)*.33);B=fract(B*.3+mod(mod(i+1.,n),3.)*.33);L=fract(L*.3+mod(mod(i-1.,n),3.)*.33);
vec3 k=melt2(soft(A*.95),soft(B*.7+.1),f*f);vec3 was=melt2(soft(L*.95),soft(A*.7+.1),1.);k=melt2(was,k,smoothstep(0.,e,f));k=melt2(k,uPal[4],.6*smoothstep(.55,1.,noise(vec2(cos(z),sin(z))*1.6+r*.8+uAt)+.5));k+=uPal[5]*.4*exp(-r*r*30.)*(.5+uSwell);return grain(k,p);}` },
  cusp: { name: 'Cusps', about: 'Mirrored curves that meet in a point, lit along one side', gradient: 1, palette: 'Periwinkle', sounds: 'latebus', scale: 1, knobs: { bend: ['Curve', 50], detail: ['Glow', 50], shine: ['Grain', 38], spread: ['How many', 45] }, code: `
vec4 piece(vec2 p){float x=abs(p.x+.06*sin(T*.13))/uHalf.x,y=p.y/uHalf.y;vec3 k=melt2(uPal[0],uPal[1],.35+.5*noise(vec2(x*1.2,y*1.1-T*.05)+uAt)+.15*uSwell);float n=floor(2.+K.w*3.4),w=mix(.05,.5,K.y);
for(int i=0;i<5;i++){if(float(i)>=n)break;float j=float(i),s=mod(j,2.)<.5?1.:-1.,c=1.1-(j+.5)/n*2.2+.07*sin(T*.19+j*2.1+uAt.x),f=c+s*(mix(.35,1.35,K.x)*pow(x,.62)-.42*x*x)*(.8+.15*sin(T*.11+j)),d=(y-f)*s;
float in1=smoothstep(-.012-.05*w,.012,d)*exp(-max(d,0.)/w*(1.1+.8*x)),h=exp(-abs(d)*40./(1.+6.*w));k=melt2(k,mix(uPal[2],uPal[3],.5+.5*in1),in1*.95);k=mix(k,uPal[5],h*.5);}
return grain(k,p);}` },
  horizon: { name: 'Horizon', about: 'Bands of light around the edge of a world', gradient: 1, palette: 'Sunrise', sounds: 'firstlight', scale: 1, knobs: { bend: ['Arc', 55], detail: ['Softness', 50], shine: ['Grain', 38], spread: ['Bands', 45] }, code: `
vec4 piece(vec2 p){float R=mix(9.,.9,K.x),c=-uHalf.y*.15-R,l=length(p-vec2(.15*sin(T*.1),c))-R;l+=.05*noise(vec2(p.x*1.1+T*.06,p.y*.4)+uAt);float y=.5+l/(2.*uHalf.y)*(1.+K.w*1.6)+.03*uSwell+.03*sin(T*.16);
float s=mix(.03,.4,K.y);vec3 k=uPal[0];k=melt2(k,uPal[1],smoothstep(.16-s*.4,.16+s,y));k=melt2(k,uPal[3],smoothstep(.36-s*.25,.36+s*.8,y));k=melt2(k,uPal[2],smoothstep(.5-s*.25,.52+s*.6,y));k=melt2(k,uPal[4],smoothstep(.66-s*.4,.7+s,y));k=melt2(k,uPal[5],.55*exp(-pow((y-.36)/(.05+s*.25),2.)));
return grain(k,p);}` },
  ribbon: { name: 'Ribbon', about: 'One band of color, hard on one side and glowing off the other', gradient: 1, palette: 'Beach', sounds: 'deckchair', scale: 1, knobs: { bend: ['Wave', 55], detail: ['Glow', 45], shine: ['Grain', 38], spread: ['Width', 45] }, code: `
vec4 piece(vec2 p){float a=.5*sin(uAt.x)+.2;vec2 x=rot(a)*p;vec3 k=melt2(uPal[0],uPal[3],smoothstep(-1.2,1.2,x.y+.4*noise(p*.8+uAt+T*.04)));float m=mix(.05,.62,K.x);
for(int i=0;i<2;i++){float j=float(i),c=(j-.5)*.75+m*sin(x.y*2.1+T*.22+j*2.4+uAt.y)+.35*m*sin(x.y*4.3-T*.17+j),d=x.x-c,w=mix(.05,.42,K.w)*(.55+.45*sin(x.y*1.7+j*2.+T*.13))+.03*uSwell,g=mix(.05,.7,K.y),v=smoothstep(-.012,.012,d)*mix(exp(-max(d-w,0.)/g*2.2),1.,step(d,w));vec3 q=melt2(i==0?uPal[2]:uPal[4],i==0?uPal[5]:uPal[1],clamp(d/(w+g),0.,1.));k=melt2(k,q,v);}
return grain(k,p);}` },
  slits: { name: 'Light slits', about: 'Beams that swell and pinch where they cross', gradient: 1, palette: 'Lava', sounds: 'halogen', scale: 1, knobs: { bend: ['Pinch', 60], detail: ['Glow', 45], shine: ['Grain', 38], spread: ['How many', 35] }, code: `
vec4 piece(vec2 p){vec3 k=uPal[0];float n=floor(1.+K.w*3.99),g=mix(.02,.32,K.y);for(int v=0;v<2;v++){vec2 x=v==0?p:p.yx,h=v==0?uHalf:uHalf.yx;for(int i=0;i<4;i++){float j=float(i),N=v==0?n+1.:n;if(j>=N)break;float c=((j+.5)/N*2.-1.)*h.x+.11*sin(T*.15+j*2.+uAt.x+float(v)),y=x.y+T*.05*(mod(j,2.)<.5?1.:-1.),w=(.018+.09*pow(abs(sin(y*2.1+j*1.7+uAt.y)),mix(.3,4.,K.x)))*(1.+.5*uSwell),d=abs(x.x-c)-w,l=d<0.?1.:exp(-d/g*2.6)*.85;
vec3 q=melt2(uPal[1],v==0?uPal[2]:uPal[4],l);q=melt2(q,uPal[3],smoothstep(.55,.95,l));q=melt2(q,uPal[5],smoothstep(0.,-.05,d));k=1.-(1.-k)*(1.-q*l*(v==0?1.:.92));}}return grain(k,p);}` },
  halo: { name: 'Halo', about: 'A sun inside a ring inside a sky', gradient: 1, palette: 'Sunrise', sounds: 'saltwater', scale: 1, knobs: { bend: ['Stretch', 35], detail: ['Softness', 35], shine: ['Grain', 38], spread: ['Size', 50] }, code: `
vec4 piece(vec2 p){vec2 x=p-vec2(.06*sin(T*.13),.1+.05*cos(T*.11));x.x/=mix(1.,1.9,K.x);x+=.03*vec2(sin(p.y*2.3+uAt.x+T*.3),sin(p.x*2.1+uAt.y-T*.26));float r=length(x)/mix(.45,1.15,K.w)/(1.+.06*uSwell),s=mix(.02,.3,K.y);
vec3 k=melt2(uPal[0],uPal[1],smoothstep(1.,-1.,p.y/uHalf.y));k=melt2(uPal[2],k,smoothstep(1.02,1.05+s*1.6,r));k=melt2(uPal[3],k,smoothstep(.88-s,.92+s,r));vec3 sun=melt2(uPal[4],melt2(uPal[0],uPal[1],.7),smoothstep(-.35,.3,x.y/mix(.45,1.15,K.w)));k=melt2(sun,k,smoothstep(.4-s*.4,.42+s*.6,r));return grain(k,p);}` },
  folds: { name: 'Folded light', about: 'Flat planes of light, each with one crisp edge', gradient: 1, palette: 'Sage', sounds: 'paperboats', scale: 1, knobs: { bend: ['Angle', 45], detail: ['Softness', 50], shine: ['Grain', 38], spread: ['Planes', 50] }, code: `
vec4 piece(vec2 p){float v=.55;vec2 far=vec2(1.15*uHalf.x,.25*sin(uAt.x+T*.05));float n=floor(3.+K.w*5.);for(int i=0;i<8;i++){float j=float(i);if(j>=n)break;float a=(hash(vec2(j,floor(uAt.x*5.)+40.))-.5)*mix(.4,3.,K.x)+.09*sin(T*.12+j*1.9);vec2 o=mix(far,vec2(-far.x*.7,far.y*3.),step(.62,hash(vec2(j+9.,floor(uAt.y*5.)+40.)))),d=vec2(cos(a),sin(a));float e=dot(p-o,vec2(-d.y,d.x)),s=mod(j,2.)<.5?1.:-1.,g=mix(.12,1.3,K.y);v+=s*.34*smoothstep(-.006,.006,e)*exp(-max(e,0.)/g*1.6);}
v+=.22*noise(p*.7+uAt+T*.04)+.06*uSwell;vec3 k=soft(v);return grain(melt2(k,uPal[4],.3*smoothstep(.1,.6,noise(p*.8-uAt))),p);}` },
  tide: { name: 'Color field', about: 'Two fields of color with light where they touch', gradient: 1, palette: 'Beach', sounds: 'goodnerves', scale: 1, knobs: { bend: ['Wave', 50], detail: ['Softness', 45], shine: ['Grain', 38], spread: ['Light between', 55] }, code: `
vec4 piece(vec2 p){float e=p.y+mix(.05,.95,K.x)*(.24*sin(p.x*2.1+uAt.x+T*.21)+.16*sin(p.x*3.7-uAt.y-T*.17)+.07*sin(p.x*6.1+uAt.x*2.+T*.13))+.05*uSwell,s=mix(.02,.42,K.y);vec3 a=melt2(uPal[0],uPal[1],smoothstep(1.3,-.1,e)*.7),b=melt2(uPal[3],uPal[4],smoothstep(-.1,-1.4,e));vec3 k=melt2(b,a,smoothstep(-s,s,e));float g=exp(-pow((e+.02)/(s*.9+.02+.12*K.w),2.));k=melt2(k,uPal[2],g*min(1.,K.w*1.7));k=melt2(k,uPal[5],pow(g,5.)*K.w*.5);return grain(k,p);}` },
  petals: { name: 'Petals', about: 'Blots that swell, touch and let go', gradient: 1, palette: 'Limeade', sounds: 'elbow', scale: 1, knobs: { bend: ['Tangle', 50], detail: ['Softness', 45], shine: ['Grain', 38], spread: ['Fill', 50] }, code: `
vec4 piece(vec2 p){vec2 x=p*1.15+mix(.1,1.2,K.x)*vec2(noise(p*.9+uAt+T*.07),noise(p*.9+uAt.yx+3.-T*.06));float f=noise(x*1.25+uAt+vec2(0,T*.05))+.18*noise(x*2.7-uAt)+(K.w-.5)*.55+.06*uSwell,s=mix(.015,.32,K.y),h=noise(x*.8-uAt+7.);
vec3 k=melt2(uPal[3],uPal[5],.5+h);k=melt2(k,uPal[4],.55*smoothstep(-.4,-.02,f)*smoothstep(-.1,.5,h));k=melt2(k,uPal[2],smoothstep(-s*.7,s,f));k=melt2(k,uPal[1],smoothstep(.1,.1+s*1.6,f));k=melt2(k,uPal[0],smoothstep(.26,.36+s*1.6,f));return grain(k,p);}` },
  plume: { name: 'Plume', about: 'A glow coming up through the dark', gradient: 1, palette: 'Teal', sounds: 'nightdrive', scale: 1, knobs: { bend: ['Curl', 50], detail: ['Spread', 50], shine: ['Grain', 42], spread: ['Brightness', 55] }, code: `
vec4 piece(vec2 p){vec2 x=rot(.6*sin(uAt.x))*p;x+=mix(.1,.9,K.x)*vec2(noise(x*.9+uAt+T*.06),noise(x*.8-uAt-T*.05));float c=.42*sin(x.y*1.9+T*.14),d=x.x-c,s=mix(.07,.6,K.y),v=exp(-pow(d/s,2.)*(d>0.?.6:3.))*(.45+.55*smoothstep(1.1,-.5,x.y))*mix(.35,1.25,K.w)*(1.+.35*uSwell);v+=.3*K.w*exp(-pow((d+.75)/(s*1.6),2.))*smoothstep(-.6,.9,x.y);vec3 k=soft(v*.86);k=melt2(k,uPal[4],.45*smoothstep(.1,.5,v)*smoothstep(.75,.3,v)*smoothstep(-.3,.4,noise(p+uAt)));return grain(k,p);}` },
  fluted: { name: 'Fluted glass', about: 'A mesh of color seen through ribbed glass', gradient: 1, palette: 'Signal', sounds: 'forklift', scale: 1, knobs: { bend: ['Warp', 50], detail: ['Softness', 40], shine: ['Grain', 22], spread: ['Ribs', 45] }, code: `
vec3 field(vec2 p){vec2 x=p+mix(.05,.8,K.x)*vec2(noise(p*.8+uAt+T*.07),noise(p*.8-uAt-T*.06));float a=.5+.62*noise(x*.85+uAt.yx),b=noise(x*.8-uAt+9.);vec3 k=soft(a);return melt2(k,uPal[4],smoothstep(.0,.45,b)*.8);}
vec4 piece(vec2 p){float n=floor(mix(4.,30.,K.w))/uHalf.x*.5,f=fract(p.x*n+.5)-.5,b=f*f*f*4.+f*.5,s=mix(.9,.05,K.y);vec2 x=vec2(p.x-f/n+b*(s*1.4+.6/n),p.y+f*f*s*.25);vec3 k=field(x*(1.+.03*uSwell));k*=1.+.16*(1.-K.y)*(-f*1.6);k+=uPal[5]*.12*(1.-K.y)*smoothstep(.06,0.,abs(f+.4));return grain(k,p);}` },
  melt: { name: 'Melted picture', about: 'Your photos and videos, or the studio’s, bent by the same noise', palette: 'Oil', sounds: 'worncarpet', pictures: 1, lit: 1, scale: 1, knobs: { bend: ['Melt', 34], detail: ['Fine folds', 40], shine: ['Relief', 30], spread: ['Palette', 0] }, code: `
uniform sampler2D uPic;uniform vec4 uCell;uniform vec2 uFit,uLev;
vec4 piece(vec2 p){float n=mix(2.,5.5,K.y),b=mix(0.,1.5,K.x*K.x)*(1.+.35*uSwell),t=T*.05;vec2 x=p*.8+uAt,q=vec2(cloud(x+t,3.),cloud(x*1.1+vec2(5.2,1.3)-t*.8,3.)),r=vec2(cloud(x*1.3+2.2*q+vec2(1.7,t),n),cloud(x*1.3+2.2*q+vec2(8.3,2.8-t),n));
vec2 u=.5+(p/uHalf*.5*vec2(1,-1)+b*r*.75)*uFit;u=1.-abs(1.-mod(u,2.));vec4 s=texture(uPic,uCell.xy+clamp(u,.004,.996)*uCell.zw);vec3 c=clamp((s.rgb-uLev.x)/(uLev.y-uLev.x),0.,1.);c=mix(tone(.35+.5*r.x),c,s.a);float l=dot(c,vec3(.3,.59,.11));
return vec4(mix(c,mix(tone(l*1.05),uPal[4],.4*smoothstep(.2,.7,r.y+.2)),K.w)*(1.+.12*uHit*r.x),(r.x+r.y)*.22*min(1.,b*2.)+l*.012);}` },
};

const FLAT = `#version 300 es
out vec2 q;void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1);gl_Position=vec4(q*2.-1.,0,1);}`;
/* where a dot is: folded, turned, and moved by a ring that runs out from a tap */
const MAIN = `
in vec2 q;out vec4 o;uniform int uFold;uniform float uZoom,uSpin,uRing;
void main(){vec2 p=(q*2.-1.)*uHalf;float l=length(p);if(uRing<3.){float w=l-uRing*1.3;p+=p/max(l,.05)*.09*exp(-uRing*1.6)*sin(w*16.)*exp(-w*w*14.);}
if(uFold==1)p.x=abs(p.x)-.12;else if(uFold==2)p=abs(p)-.12;else if(uFold>2){float n=uFold==4?10.:6.,a=atan(p.y,p.x)+(uFold==5?uSpin:0.),s=TAU/n;a=abs(mod(a,s)-s*.5);p=length(p)*vec2(cos(a),sin(a));if(uFold==5)p=rot(-uSpin*1.7)*p;}
#ifdef DEEP
o=piece(p/uZoom);
#else
o=piece((p-uTurn)/uZoom);
#endif
}`;
/* up to full size: the light from the side, the way over from the last piece, and a grain too fine to see that stops soft colors going in steps */
const LAST = `#version 300 es
precision highp float;in vec2 q;out vec4 o;uniform sampler2D uPicture,uWas;uniform vec2 uStep,uHalf;uniform float uLit,uFade,uPx,uMuch;uniform vec3 uTop;uniform sampler2D uUnder;uniform int uHow;
float li(vec3 c){return dot(c,vec3(.3,.59,.11));}float at(vec2 x){return li(min(texture(uPicture,x).rgb,1.));}vec3 un(vec2 x){return texture(uUnder,vec2(x.x,1.-x.y)).rgb;}
void main(){vec4 s=texture(uPicture,q);vec3 c=s.rgb;if(uLit>0.){vec2 g=vec2(texture(uPicture,q+vec2(uStep.x,0)).a-texture(uPicture,q-vec2(uStep.x,0)).a,texture(uPicture,q+vec2(0,uStep.y)).a-texture(uPicture,q-vec2(0,uStep.y)).a)/(2.*uPx);
vec3 n=normalize(vec3(-g*3.2*uLit,1.)),l=normalize(vec3(-.55,.65,.75));float d=max(dot(n,l),0.)/l.z,h=pow(max(dot(n,normalize(l+vec3(0,0,1))),0.),46.);c*=mix(1.,.22+.78*min(d,1.45),min(1.,uLit*1.3));c+=uTop*h*uLit*.38*smoothstep(.02,.35,length(g));}
vec2 v=(q-.5)*2.;c*=1.-.16*smoothstep(.5,2.,dot(v,v));c=c/(1.+max(max(c.r,max(c.g,c.b))-1.,0.)*.6);
/* laid over a picture: 1 bends it, 2 colors it, the rest as light, ink and masks */
if(uHow>0){vec3 b=un(q),z=c;float l=li(b);c=clamp(c,0.,1.);
if(uHow==1){vec2 a=.026/uHalf,e=.008/uHalf,g=vec2(at(q+vec2(a.x,0))-at(q-vec2(a.x,0)),at(q+vec2(0,a.y))-at(q-vec2(0,a.y)))+.6*vec2(at(q+vec2(e.x,0))-at(q-vec2(e.x,0)),at(q+vec2(0,e.y))-at(q-vec2(0,e.y)));g=g/(1.+.7*length(g));vec2 d=g*uMuch*.17/uHalf;z=vec3(un(q+d*.92).r,un(q+d).g,un(q+d*1.08).b)*(1.+(g.y-g.x)*.42*uMuch);}
else{if(uHow==2){float k=l-li(c);z=clamp(c+k,0.,1.);z=mix(z,c*(.25+1.2*l),.35);}else if(uHow==3)z=mix(b*(b+2.*c*(1.-b)),mix(2.*b*c,1.-2.*(1.-b)*(1.-c),step(.5,b)),.5);else if(uHow==4)z=1.-(1.-b)*(1.-c);else if(uHow==5)z=b*c;else if(uHow==6)z=abs(b-c);else if(uHow==7)z=mix(b,c,1.-smoothstep(.22,.55,l));else if(uHow==8)z=mix(b,c,smoothstep(.42,.75,l));else z=c;z=mix(b,z,uMuch);}c=z;}
if(uFade>0.)c=mix(c,texture(uWas,q).rgb,uFade*uFade*(3.-2.*uFade));
float r=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));o=vec4(c+(r-.5)/255.,1);}`;

self.Shaders = class Shaders {
  constructor(canvas, { seed = 1, small = false } = {}) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); if (!gl) throw Error('no WebGL 2');
    this.canvas = canvas; this.small = small; this.ear = new self.Ear(); this.react = this.speed = this.zoom = this.near = 1; this.fold = 'none'; this.k = { bend: .5, detail: .5, shine: .5, spread: .5 }; this.time = this.flow = this.spin = this.swell = 0; this.fade = 0; this.ring = 9; this.turn = [0, 0]; this.name = ''; this.w = this.h = 2; this.made = {}; this.items = []; this.shot = null;
    this.soft = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'); this.later = gl.getExtension('KHR_parallel_shader_compile'); gl.bindVertexArray(gl.createVertexArray()); this.last = this.finish(this.start(FLAT, LAST));
    const tex = this.tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); return t; };
    this.picture = tex(); this.was = tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, null); this.none = tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); this.fb = gl.createFramebuffer(); this.palette('Agate'); this.again(seed);
  }
  start(v, f) { const gl = this.gl, p = gl.createProgram(), S = [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].map(([t, s]) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); return x; }); gl.linkProgram(p); return { p, S }; }
  finish(m) { if (m.u) return m; const gl = this.gl; if (!gl.getProgramParameter(m.p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(m.S.map(x => gl.getShaderInfoLog(x)).join('') || gl.getProgramInfoLog(m.p)); m.u = {}; for (let i = gl.getProgramParameter(m.p, gl.ACTIVE_UNIFORMS) || 0; i--;) { const n = gl.getActiveUniform(m.p, i).name; m.u[n.replace('[0]', '')] = gl.getUniformLocation(m.p, n); } return m; }
  /** Another piece. It is put together off to the side, so the picture and the sound go on until it is ready. */
  async piece(name) {
    if (!PIECES[name]) name = 'marble'; if (this.want === name) return this.coming; this.want = name; const x = PIECES[name], m = this.made[name] ||= this.start(FLAT, HEAD + (/uTurn/.test(x.code) ? '#define DEEP\n' : '') + x.code + MAIN);
    return this.coming = (async () => {
      if (this.name && !m.u && this.later) for (let i = 0; i < 600 && !this.gl.isContextLost() && !this.gl.getProgramParameter(m.p, this.later.COMPLETION_STATUS_KHR); i++) await new Promise(ok => setTimeout(ok, 8));
      this.finish(m); if (this.want !== name) return; if (this.name && this.drew) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, this.was); gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 0, 0, this.w, this.h, 0); this.fade = 1; } this.name = name; this.now = m; this.turn = [0, 0]; this.sheet();
    })();
  }
  /** Somewhere else in the same piece. */
  again(seed) { this.seed = seed; const r = this.dice = dice(seed); this.at = [r() * 40 - 20, r() * 40 - 20]; }
  palette(name) { this.pal = name; this.inks = new Float32Array((PALETTES[name] || PALETTES.Agate).flatMap(hex)); }
  resize(w, h) { if (w === this.w && h === this.h) return; this.w = this.canvas.width = w; this.h = this.canvas.height = h; this.sheet(); }
  sheet() { const gl = this.gl, k = (PIECES[this.name]?.scale || 1) * (this.small ? .85 : 1), W = Math.max(2, Math.round(this.w * k)), H = Math.max(2, Math.round(this.h * k)), u = Math.min(this.w, this.h); this.W = this.w / u; this.H = this.h / u; if (W === this.pw && H === this.ph) return; this.pw = W; this.ph = H; gl.bindTexture(gl.TEXTURE_2D, this.picture); gl.texImage2D(gl.TEXTURE_2D, 0, this.soft ? gl.RGBA16F : gl.RGBA8, W, H, 0, gl.RGBA, this.soft ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null); }
  bump() { this.ring = 0; this.next(); } move(x, y) { const k = 2 / Math.min(this.w, this.h) * (this.w / (this.canvas.clientWidth || this.w)), deep = /uTurn/.test(PIECES[this.name]?.code); this.turn[0] += x * (deep ? .006 : k); this.turn[1] = deep ? clamp(this.turn[1] + y * .004, -.9, .9) : this.turn[1] - y * k; }
  /* the pictures for the melted one: the same hand Blocks and Flash are dealt (blocks/cast.js) */
  cast(items) { const gl = this.gl; for (const i of this.items) gl.deleteTexture(i.tex); this.items = items.map(i => { const tex = this.tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, i.image); return { ...i, sw: i.image.width, sh: i.image.height, image: null, tex }; }); this.shot = null; this.next(); }
  next() { const n = this.items.length; if (!n) return; let i = Math.floor(this.dice() * n); if (this.shot && n > 1 && this.items[i] === this.shot.it) i = (i + 1) % n; const it = this.items[i]; this.shot = { it, at: this.time, off: Math.floor(this.dice() * it.n / it.run) * it.run }; }
  hear(L, R, rate, dt) { const e = this.ear; e.hear(L, R, rate, dt); this.time += dt; this.flow += dt * this.speed * (.75 + .8 * e.mid * this.react); this.spin += dt * this.speed * .06 * (1 + e.low * this.react); this.swell += (e.low * this.react - this.swell) * (1 - Math.exp(-dt * 3.2)); this.ring += dt; this.fade = Math.max(0, this.fade - dt / .7); }
  /** Over another picture: `under` is that picture, `how` one of HOWS, `much` 0 to 1. The melted one melts it. */
  draw(under, how = '', much = 1) {
    const gl = this.gl, m = this.now, x = PIECES[this.name], e = this.ear, r = Math.min(1.6, this.react); if (!m) return; const u = m.u, deep = /uTurn/.test(x.code);
    gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.picture, 0); gl.viewport(0, 0, this.pw, this.ph); gl.useProgram(m.p);
    gl.uniform3fv(u.uPal, this.inks); gl.uniform4f(u.uK, this.k.bend, this.k.detail, this.k.shine, this.k.spread); gl.uniform1f(u.uT, this.flow); gl.uniform1f(u.uHit, e.hit * r); gl.uniform1f(u.uSwell, this.swell); gl.uniform3f(u.uEar, e.low * r, e.mid * r, e.high * r); gl.uniform2f(u.uHalf, this.W, this.H); gl.uniform2f(u.uAt, ...this.at); gl.uniform2f(u.uTurn, ...this.turn); const z = this.zoom * this.near; gl.uniform1f(u.uZoom, z); gl.uniform1f(u.uPx, 2 * this.W / this.pw / z); gl.uniform1i(u.uFold, Object.keys(FOLDS).indexOf(this.fold)); gl.uniform1f(u.uSpin, this.spin); gl.uniform1f(u.uRing, this.ring);
    if (under) { this.below ||= this.tex(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.below); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, under); }
    if (x.pictures) { const s = under ? { at: 0, off: 0, it: { tex: this.below, n: 1, run: 1, cols: 1, fps: 1, w: this.w, h: this.h, sw: this.w, sh: this.h, levels: [0, 1] } } : this.shot; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s ? s.it.tex : this.none); gl.uniform1i(u.uPic, 0); if (s) { const it = s.it, n = it.run * 2 - 2, i = Math.floor((this.time - s.at) * it.fps), y = n > 0 ? i % n : 0, f = it.n < 2 ? 0 : it.mine ? s.off + (y < it.run ? y : n - y) : i % it.n, S = it.w / it.h, A = this.W / this.H, cut = it.kind === 'cut'; gl.uniform4f(u.uCell, (f % it.cols) * it.w / it.sw, Math.floor(f / it.cols) * it.h / it.sh, it.w / it.sw, it.h / it.sh); gl.uniform2f(u.uFit, cut ? (A < S ? 1 : A / S) : (A < S ? A / S : 1), cut ? (A < S ? S / A : 1) : (A < S ? 1 : S / A)); gl.uniform2f(u.uLev, ...it.levels); } else { gl.uniform4f(u.uCell, 0, 0, 1, 1); gl.uniform2f(u.uFit, 1, 1); gl.uniform2f(u.uLev, 0, 1); } }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const l = this.last; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h); gl.useProgram(l.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.was); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.picture); gl.uniform1i(l.u.uPicture, 0); gl.uniform1i(l.u.uWas, 1); gl.uniform1i(l.u.uUnder, 2); gl.uniform2f(l.u.uHalf, this.W, this.H); gl.uniform1i(l.u.uHow, under ? Object.keys(HOWS).indexOf(how) + 1 : 0); gl.uniform1f(l.u.uMuch, much); gl.uniform2f(l.u.uStep, 1 / this.pw, 1 / this.ph); gl.uniform1f(l.u.uPx, 2 * this.W / this.pw); gl.uniform1f(l.u.uLit, x.lit && this.soft ? this.k.shine * 1.25 : 0); gl.uniform1f(l.u.uFade, this.fade); gl.uniform3fv(l.u.uTop, this.inks.subarray(15, 18)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); this.drew = true;
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
};
Object.assign(self.Shaders, { PALETTES, PIECES, FOLDS, HOWS });
}
