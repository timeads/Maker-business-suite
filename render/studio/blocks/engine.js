/* Blocks of time. Every frame of a picture is laid behind the one before it, so a
   film becomes a solid thing: its front is now, its depth is the last few seconds,
   and its sides are the edge of the picture drawn out into threads. That solid is
   cut, sliced, stacked and built into isometric shapes, moved by sound.

     const b = new Blocks(canvas, { seed: 7, small: true });
     b.cast(await Cast.deal('films', 7, true));  b.palette('Concrete');  b.shape = 'block';
     b.resize(1080, 1920);  b.hear(L, R, rate, dt);  b.draw(dt);                 */
{
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, TAU = Math.PI * 2, ISO = Math.atan(Math.SQRT1_2), LAYERS = 96;
/* ground, three colors, and the lines */
const PALETTES = {
  Concrete: ['#a4a9ac', '#565c61', '#e9e6df', '#25282b', '#f6f7f7'], Chalk: ['#f1eee6', '#d8472b', '#2a4b9b', '#e9b93a', '#1b1b1d'], Night: ['#0b0a1c', '#ff5a62', '#20c0ff', '#2a24f0', '#f6f2ff'],
  Safety: ['#ff5a1f', '#1a0f0a', '#ffd9b8', '#7a1f0c', '#fff6ea'], Blueprint: ['#10389c', '#7fb4ff', '#eaf3ff', '#0a1f5c', '#ffffff'], Mint: ['#bfe3d3', '#1f6f63', '#ff6f59', '#f6e7b4', '#0d2b28'],
  Butter: ['#ffd968', '#c8371e', '#2c5f8a', '#fff4cf', '#2a1a10'], Carbon: ['#111213', '#ececea', '#8d8f91', '#3a3c3e', '#ffffff'], Rose: ['#f3c3cc', '#a3123f', '#f2542d', '#fff0ee', '#3a0a1c'],
  Lichen: ['#6f7a63', '#d9dc9f', '#c05a36', '#2f3a2c', '#f7f6e4'], Ultraviolet: ['#2b0f5e', '#c7ff3d', '#ff4fa0', '#6b3df0', '#f4ecff'], Paper: ['#e9dfcb', '#1c4e80', '#b5442c', '#8f8a6b', '#17130e'],
};
const SHAPES = { block: 'Cut block', rolling: 'Rolling blocks', slabs: 'Pulled apart', cubes: 'Tumbling blocks', city: 'City', stairs: 'Stairs', tower: 'Twisted tower', hall: 'Corridor', built: 'Built from blocks' };
const LAYOUTS = { one: 'One', sheet: 'Sheet', repeat: 'Repeat', town: 'Town' }, LOOKS = { film: 'Picture', line: 'Line', shaded: 'Shaded', color: 'Color', mixed: 'Mixed', window: 'Window' }, RAMPS = { none: 'None', some: 'Some', lots: 'Lots' }, PAPERS = { none: 'None', lines: 'Triangles', dots: 'Dots' }, BACKS = { plain: 'Plain color', blur: 'The picture, blurred' };
const VIEWS = { swing: 'Swing', iso: 'Isometric', turn: 'Slow turn', tumble: 'Tumble' };
const FAULTS = { mixed: 'Changing', none: 'As it is', dots: 'Pixels', torn: 'Torn', two: 'Two colors', heat: 'Recolored' }, FAULT = ['none', 'dots', 'torn', 'two', 'heat'];
/* the way each shape is best seen */
const BEST = { block: 'swing', slabs: 'swing', cubes: 'iso', city: 'iso', stairs: 'iso', tower: 'turn', hall: 'iso', rolling: 'iso', built: 'iso' };

const HEAD = '#version 300 es\nprecision highp float;precision highp sampler3D;\n';
const FLAT = HEAD + 'in vec2 p;out vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const HASH = 'float h1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}';
/* one frame of the picture, with whatever is wrong with it */
const FRAME = HEAD + `in vec2 uv;out vec4 o;uniform sampler2D src;uniform vec4 crop,cell;uniform vec2 lev,eps;uniform int fault;uniform float sd,amt,real,tick,face;uniform vec3 under,ramp[5];${HASH}
vec3 get(vec2 p){vec2 q=crop.xy+(p-.5)*2.*crop.zw;q=1.-abs(1.-mod(q,2.));vec4 c=texture(src,cell.xy+clamp(q,eps,1.-eps)*cell.zw);vec3 v=(c.rgb-lev.x*c.a)/(lev.y-lev.x);return clamp(v,0.,1.)+under*(1.-c.a);}
float lum(vec3 c){return dot(c,vec3(.3,.59,.11));}
vec3 heat(float l){l=clamp(l,0.,.999)*4.;int i=int(l);return mix(ramp[i],ramp[i+1],fract(l));}
float bayer(vec2 p){ivec2 i=ivec2(mod(p,4.));int m[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);return (float(m[i.y*4+i.x])+.5)/16.;}
void main(){vec2 p=uv;vec3 c;
 if(fault==1){float n=floor(mix(56.,150.,h1(vec2(sd,3.))));vec2 g=vec2(floor(n*sqrt(face)),floor(n/sqrt(face))),i=floor(p*g);c=get((i+.5)/g);float t=bayer(i);if(h1(vec2(sd,9.))<.55)c=step(vec3(t),c*1.05);else c=mix(ramp[0],ramp[4],step(t,lum(c)));o=vec4(c,1.);return;}
 if(fault==2){float row=floor(p.y*28.),r=h1(vec2(row,floor(tick*7.)+sd));if(r<.3+.4*amt)p.x+=(h1(vec2(row,sd+floor(tick*3.)))-.5)*.7;vec2 b=floor(p*vec2(7.,13.));float q=h1(b+sd+floor(tick*4.));c=get(p);if(q<.12+.2*amt)c=get(p+vec2(.21,.13)*(h1(b.yx+sd)-.5)*3.).gbr;else if(q<.2+.3*amt)c=1.-c.brg;}
 else c=get(p);
 float l=lum(c);if(fault==3){float s=1.5/900.;c=mix(ramp[int(h1(vec2(sd,5.))*1.99)],ramp[3+int(h1(vec2(sd,6.))*1.99)],smoothstep(.42,.5,l));}
 else if(fault==4)c=heat(l);else c=mix(heat(l),c,real);o=vec4(c,1.);}`;
/* boxes. Where a point on one falls in the picture and how long ago is worked out here:
   0 the front is the picture, 1 the top is the picture, 2 every face is a window on it, 3 the inside of a cut, 4 a corridor */
const SOLID_V = HEAD + `in vec3 pos,nor;in vec4 a0,a1,a2,a3;uniform mat4 vp;uniform sampler2D front;out vec3 tc,wp;out float lit;flat out float mode;
void main(){vec3 c=a0.xyz,h=a1.xyz;mode=a1.w;vec3 q=pos*.5+.5;
 if(mode==1.){float l=dot(textureLod(front,a2.xy+a3.xy*.5,5.).rgb,vec3(.3,.59,.11));float H=h.y*(.06+l*a2.w);c.y+=H-h.y;h.y=H;}
 float s=sin(a0.w),k=cos(a0.w);vec3 p=pos*h;p.xz=vec2(k*p.x+s*p.z,k*p.z-s*p.x);wp=p+c;vec3 n=nor;n.xz=vec2(k*n.x+s*n.z,k*n.z-s*n.x);gl_Position=vp*vec4(wp,1.);
 if(mode==3.){vec3 u=(wp-a2.xyz+a3.xyz)/(2.*a3.xyz);tc=vec3(u.x,1.-u.y,1.-u.z);n=-n;}
 else if(mode==4.){tc=vec3(q.x,1.-q.y,q.z);n=-n;}
 else if(mode==2.){vec2 u=gl_Position.xy/gl_Position.w*.5+.5;tc=vec3(u.x,1.-u.y,a2.z+(nor.y>.5?0.:nor.x>.5?a3.w:a3.w*2.));}
 else if(mode==1.)tc=vec3(a2.xy+vec2(q.x,q.z)*a3.xy,(1.-q.y)*h.y*2.*a3.z);
 else tc=a2.xyz+vec3(q.x,1.-q.y,1.-q.z)*a3.xyz;
 lit=.6+.46*max(0.,dot(normalize(n),normalize(vec3(.42,.8,.95))));if(mode==4.)lit=mix(1.05,.5,q.z*q.z);if(mode==1.||mode==2.)lit=nor.y>.5?1.04:abs(nor.x)>.5?.66:.86;}`;
const SOLID_F = HEAD + `in vec3 tc,wp;in float lit;flat in float mode;out vec4 o;uniform sampler3D old;uniform sampler2D front;uniform float depth,head,part;uniform vec3 cutC,cutH,boxC,boxH;uniform float cut;
void main(){vec3 d=abs(wp-cutC)-cutH;if(cut>0.&&mode==0.&&max(d.x,max(d.y,d.z))<0.)discard;if(mode==3.){vec3 e=abs(wp-boxC)-boxH;if(max(e.x,max(e.y,e.z))>.0014)discard;}
 float z=clamp(tc.z,0.,1.)*depth;vec2 u=clamp(tc.xy,.002,.998);vec3 c;if(z<max(part,.02))c=texture(front,u).rgb;else c=texture(old,vec3(u,(head-(z-part)+.5)/${LAYERS}.)).rgb;o=vec4(c*lit,1.);}`;
const LINE_V = HEAD + 'in vec3 p;in float a;out float f;void main(){f=a;gl_Position=vec4(p,1.);}', LINE_F = HEAD + 'in float f;out vec4 o;uniform vec3 ink;void main(){o=vec4(ink*f,f);}';
/* the ground, plain or ruled like isometric paper: L is one block's edge in pixels */
const BACK_F = HEAD + `in vec2 uv;out vec4 o;uniform vec3 ink,rule;uniform vec2 a,size,org;uniform float L,flatly,px;uniform int paper,hazy;uniform sampler2D haze;uniform vec2 hz;
float near(float x){return abs(x-floor(x+.5));}
void main(){vec2 p=(uv-.5)*a;vec3 c=ink*mix(1.03-.1*dot(p,p),1.,flatly);if(hazy>0){vec2 q=vec2(uv.x-.5,.5-uv.y)*hz+.5,e=vec2(1./128.,1./192.);c=vec3(0.);for(int i=-1;i<2;i++)for(int j=-1;j<2;j++)c+=texture(haze,q+vec2(i,j)*e).rgb*float((2-abs(i))*(2-abs(j)))/16.;c*=.84-.5*dot(uv-.5,uv-.5);}if(paper>0){vec2 q=(gl_FragCoord.xy-size*.5-org)/L;float X=q.x/.8660254,A=q.y+q.x*.57735027,B=q.y-q.x*.57735027;if(paper==1){float d=min(near(X)*.8660254,min(near(A),near(B))*.8660254)*L;c=mix(c,rule,(1.-smoothstep(px*.3,px*.9,d))*.32);}
 else{float n=floor(X+.5),y=q.y-n*.5;y=near(y);float d=length(vec2((X-n)*.8660254,y))*L;c=mix(c,rule,(1.-smoothstep(px*1.5,px*2.3,d))*.7);}}o=vec4(c,1.);}`;
/* the picture out of focus, for behind: a little of each new one at a time, so that a cut melts */
const HAZE_F = HEAD + `in vec2 uv;out vec4 o;uniform sampler2D src;uniform vec2 a;void main(){vec3 c=vec3(0.);for(int i=0;i<28;i++){float r=sqrt((float(i)+.5)/28.)*.085,t=float(i)*2.39996;c+=textureLod(src,clamp(uv+vec2(cos(t),sin(t))*r*a,.01,.99),3.6).rgb;}o=vec4(c/28.,1.);}`;
/* shapes built from blocks (forms.js): each piece knows its own middle, so it can drop in, and pull away from the rest */
const FORM = `uniform mat4 vp;uniform vec3 mid,at;uniform float gap,grow,spin,big;uniform vec2 off;uniform float scr;
vec3 lay(vec3 p,vec3 c,float o){float k=clamp(grow*1.7-o,0.,1.),e=1.-pow(1.-k,3.);vec3 q=(p-c)*smoothstep(0.,.35,k)+c-mid+(c-mid)*gap+vec3(0.,(1.-e)*5.,0.);float s=sin(spin),k2=cos(spin);q.xz=vec2(k2*q.x+s*q.z,k2*q.z-s*q.x);return q*big+at;}
vec3 way(vec3 n){float s=sin(spin),k=cos(spin);n.xz=vec2(k*n.x+s*n.z,k*n.z-s*n.x);return n;}
vec4 put(vec3 w){vec4 g=vp*vec4(w,1.);g.xy=g.xy*scr+off*g.w;return g;}`;
/* the same for a piece of a board (rolling.js), which can be turned any way */
const ROLL = `uniform mat4 vp;uniform mat3 rot;uniform vec3 mid,at;uniform float gap,big,scr;uniform vec2 off;
vec3 lay(vec3 p,vec3 c,float o){return (rot*(p-mid)+at)*big;}
vec3 way(vec3 n){return rot*n;}
vec4 put(vec3 w){vec4 g=vp*vec4(w,1.);g.xy=g.xy*scr+off*g.w;return g;}`;
const FORM_V = HEAD + `in vec3 pos,nor,cen;in vec2 oc;uniform vec3 span;${FORM}out vec3 tc;out float lit;flat out float hue;void main(){gl_Position=put(lay(pos,cen,oc.x));vec3 n=way(nor);lit=.62+.38*max(0.,n.y)+.2*max(0.,n.x)+.02*max(0.,n.z);vec3 q=(pos-mid)/span+.5;tc=vec3(q.x,1.-q.y,1.-q.z);hue=oc.y;}`;
const FORM_F = HEAD + `in vec3 tc;in float lit;flat in float hue;out vec4 o;uniform sampler3D old;uniform sampler2D front;uniform float depth,head,part;uniform int look;uniform vec3 pal[5];uniform vec2 size,crop;uniform float dim;
vec3 film(){float z=clamp(tc.z,0.,1.)*depth;vec2 u=clamp((tc.xy-.5)*crop+.5,.002,.998);return z<max(part,.02)?texture(front,u).rgb:texture(old,vec3(u,(head-(z-part)+.5)/${LAYERS}.)).rgb;}
void main(){int h=int(hue+.5),k=look;vec3 a=pal[1+h];if(k==5){vec2 u=gl_FragCoord.xy/size;o=vec4(texture(front,vec2(u.x,1.-u.y)).rgb*mix(1.,lit,.2)*dim,1.);return;}if(k==4)k=h==0?0:h==1?3:2;vec3 c=k==0?film()*min(1.12,lit*1.05):k==1?pal[0]:k==2?vec3(.86,.85,.84)*lit:a*min(1.18,lit*1.1);o=vec4(c,1.);}`;
const RIM_V = HEAD + `in float id;in vec3 p0,p1,n0,n1,cen;in vec2 os;uniform vec3 eye;uniform vec2 size;uniform float px,wob,tick;${FORM}
vec2 shake(vec3 p){p+=mid;float t=tick*2.4;return vec2(sin(dot(p,vec3(1.7,2.3,1.1))*1.9+t),cos(dot(p,vec3(2.1,1.3,1.9))*1.9+t*1.7))*wob;}
void main(){vec4 a=put(lay(p0,cen,os.x)),b=put(lay(p1,cen,os.x));bool far=dot(way(n0),eye)<=1e-4,fur=dot(way(n1),eye)<=1e-4;if((os.y>1.5&&(gap<.02||far))||(os.y>.5&&os.y<1.5&&far==fur)||(os.y<.5&&far&&fur)){gl_Position=vec4(2.,2.,2.,1.);return;}
 vec2 A=a.xy/a.w*size,B=b.xy/b.w*size;A+=shake(p0);B+=shake(p1);vec2 d=B-A;float l=length(d);d=l>.001?d/l:vec2(1.,0.);float t=id<1.5||id==3.?0.:1.,s=(id==0.||id==2.||id==5.)?1.:-1.,w=px*(1.+(t<.5?shake(p0).x:shake(p1).x)*.22/max(px,1.));vec4 g=mix(a,b,t);g.xy=(mix(A,B,t)+vec2(-d.y,d.x)*s*w+d*(t*2.-1.)*px*.7)/size*g.w;g.z-=.004*g.w;gl_Position=g;}`, RIM_F = HEAD + 'out vec4 o;uniform vec3 ink;void main(){o=vec4(ink,1.);}';

const rolled = v => v.replace(FORM, ROLL);
const program = (gl, v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); } return { p, u, at: n => gl.getAttribLocation(p, n) }; };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255), lum = c => c[0] * .3 + c[1] * .59 + c[2] * .11;

self.Blocks = class Blocks {
  constructor(canvas, { seed = 1, small = false } = {}) {
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: true }); if (!gl) throw Error('no WebGL 2'); this.canvas = canvas; this.small = small; this.ear = new Ear();
    this.shape = 'block'; this.view = 'swing'; this.fault = 'mixed'; this.wire = true; this.react = 1; this.speed = 1; this.cuts = .5; this.thick = .4; this.fine = .5; this.real = 1; this.zoom = 1; this.lift = 0; this.time = 0; this.hand = [0, 0]; this.items = []; this.w = this.h = 2; this.again(seed);
    this.pf = program(gl, FLAT, FRAME); this.ps = program(gl, SOLID_V, SOLID_F); this.pl = program(gl, LINE_V, LINE_F); this.pb = program(gl, FLAT, BACK_F); this.pg = program(gl, FORM_V, FORM_F); this.pr = program(gl, RIM_V, RIM_F); this.form = 'all'; this.layout = 'one'; this.look = 'film'; this.ramps = 'some'; this.paper = 'none'; this.many = .4; this.cells = []; this.back = 'plain'; this.rough = false; this.boards = []; this.kinds = new Map(); this.pq = program(gl, rolled(FORM_V), FORM_F); this.pk = program(gl, rolled(RIM_V), RIM_F); this.pz = program(gl, FLAT, HAZE_F);
    const buf = d => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; };
    this.flat = gl.createVertexArray(); gl.bindVertexArray(this.flat); buf(new Float32Array([-1, -1, 3, -1, -1, 3])); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); for (const p of [this.pf, this.pb, this.pz]) if (p.at('p') !== 0) { gl.bindAttribLocation(p.p, 0, 'p'); gl.linkProgram(p.p); for (const n in p.u) p.u[n] = gl.getUniformLocation(p.p, n); }
    const v = []; for (const [ax, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) { const n = [0, 0, 0]; n[ax] = s; const a = (ax + 1) % 3, b = (ax + 2) % 3, at = (x, y) => { const p = [0, 0, 0]; p[ax] = s; p[a] = x * s; p[b] = y; return [...p, ...n]; }; for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) v.push(...at(x, y)); }
    this.solid = gl.createVertexArray(); gl.bindVertexArray(this.solid); buf(new Float32Array(v)); for (const [n, o] of [['pos', 0], ['nor', 12]]) { const l = this.ps.at(n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o); }
    this.MOST = 1000; this.box = new Float32Array(this.MOST * 16); this.boxes = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.boxes); gl.bufferData(gl.ARRAY_BUFFER, this.box.byteLength, gl.DYNAMIC_DRAW); for (let i = 0; i < 4; i++) { const l = this.ps.at('a' + i); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 64, i * 16); gl.vertexAttribDivisor(l, 1); }
    this.lines = gl.createVertexArray(); gl.bindVertexArray(this.lines); this.lineB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineB); for (const [n, s, o] of [['p', 3, 0], ['a', 1, 12]]) { const l = this.pl.at(n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, gl.FLOAT, false, 16, o); } gl.bindVertexArray(null);
    /* what is shown now, sharp, and everything before it, smaller */
    const [W, H] = this.now = small ? [640, 960] : [1024, 1536], [w, h] = this.was = small ? [160, 240] : [224, 336]; const tex = (t, min) => { const x = gl.createTexture(); gl.bindTexture(t, x); gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(t, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return x; };
    this.front = tex(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR); gl.texStorage2D(gl.TEXTURE_2D, 8, gl.RGBA8, W, H); this.old = tex(gl.TEXTURE_3D, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT); gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, w, h, LAYERS); this.fb = gl.createFramebuffer(); this.tex = tex; this.haze = tex(gl.TEXTURE_2D, gl.LINEAR); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 128, 192); this.head = 0; this.part = 0; this.palette('Concrete');
  }
  again(seed) { this.dice = Cast.dice(seed); this.shot = null; this.sinceCut = 9; this.nook = null; this.rings = []; this.filled = false; this.seen = this.ear.count; this.yaw = 0; this.bdice = Cast.dice(seed ^ 0x51f7); this.hazed = false; this.rolled = 0; this.clear(); }
  palette(name) { this.pal = name; const c = this.colors = PALETTES[name].map(rgb); this.ramp = [...c].sort((a, b) => lum(a) - lum(b)).flat(); }
  cast(items) { const gl = this.gl; for (const i of this.items) gl.deleteTexture(i.tex); this.items = items.map(i => { const tex = this.tex(gl.TEXTURE_2D, gl.LINEAR); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, i.image); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); return { ...i, image: null, sw: i.image.width, sh: i.image.height, tex }; }); this.last = -1; this.cutTo(); if (!this.filled) this.fill(); }
  resize(w, h) { if (w === this.w && h === this.h) return; this.canvas.width = this.w = w; this.canvas.height = this.h = h; }
  hear(L, R, rate, dt) { this.ear.hear(L, R, rate, dt); }
  bump() { this.cutTo(); this.swapped = this.time; this.swap(2); this.roll(3); this.move(); this.ring(1); }
  turn(x, y) { this.hand[0] += x * .008; this.hand[1] = clamp(this.hand[1] + y * .008, -1.2, 1.2); } grow(k) { this.zoom = clamp(this.zoom * k, .4, 4); }
  /** Whether it is made of solid pieces, built or rolling, and not of the film itself. */
  get made() { return this.shape === 'built' || this.shape === 'rolling'; }
  /** The shape of the picture's own rectangle, wide over tall. */
  get face() { if (this.made) return this.look === 'window' || this.back === 'blur' ? clamp(this.w / this.h, .4, 2.5) : 1; const tall = this.h > this.w * 1.2; return { block: tall ? .6 : .82, slabs: tall ? .66 : .95, cubes: this.w / this.h, city: 1, stairs: 1, tower: tall ? .5 : .72, hall: this.w / this.h }[this.shape]; }

  /* ---------- shapes built from blocks ---------- */
  clear() { for (const c of this.cells || []) this.drop(c.form); this.cells = []; this.laid = ''; this.boards = []; this.set = ''; }
  drop(f) { if (!f || --f.used > 0) return; const gl = this.gl; for (const b of f.bufs) gl.deleteBuffer(b); gl.deleteVertexArray(f.tv); gl.deleteVertexArray(f.lv); }
  /** A new shape, on the graphics chip. */
  shapeUp() {
    const gl = this.gl, size = Math.round(mix(2, 7, this.fine)), m = Forms.mesh(Forms.make({ type: this.form || 'all', size, ramps: { none: 0, some: .15, lots: .4 }[this.ramps], dice: this.bdice })); return this.load(m, this.pg, this.pr);
  }
  load(m, pg, pr) {
    const gl = this.gl, f = { ...m, used: 0, bufs: [] }, load = d => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); f.bufs.push(b); }, join = (P, l, stride, each) => { let o = 0; for (const [n, s] of l) { const a = P.at(n); if (a >= 0) { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, s, gl.FLOAT, false, stride, o); if (each) gl.vertexAttribDivisor(a, 1); } o += s * 4; } };
    f.tv = gl.createVertexArray(); gl.bindVertexArray(f.tv); load(m.tris); join(pg, [['pos', 3], ['nor', 3], ['cen', 3], ['oc', 2]], 44, false); f.lv = gl.createVertexArray(); gl.bindVertexArray(f.lv); if (!this.ids) { this.ids = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.ids); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 1, 2, 3, 4, 5]), gl.STATIC_DRAW); } gl.bindBuffer(gl.ARRAY_BUFFER, this.ids); join(pr, [['id', 1]], 4, false); load(m.lines); join(pr, [['p0', 3], ['p1', 3], ['n0', 3], ['n1', 3], ['cen', 3], ['os', 2]], 68, true); gl.bindVertexArray(null); f.nt = m.tris.length / 11; f.nl = m.lines.length / 17; f.tris = f.lines = null; return f;
  }
  /** Where the shapes go: one, a sheet of them, one over and over, or a town of them standing on the same ground. */
  settle() {
    const n = Math.round(mix(2, 6, this.many)), tall = this.h > this.w * 1.2, wide = this.w > this.h * 1.2, X = this.layout === 'one' ? 1 : this.layout === 'town' ? n : tall ? Math.max(2, Math.round(n * .8)) : wide ? n + 1 : n, Y = this.layout === 'one' ? 1 : this.layout === 'town' ? n : Math.max(2, Math.round(X * this.h / this.w)), key = [this.form, this.layout, this.ramps, Math.round(mix(2, 7, this.fine)), X, Y, this.layout === 'town' ? (this.w / this.h).toFixed(1) : ''].join(); if (key === this.laid) return; this.clear(); this.laid = key; this.across = [X, Y];
    let spots = null; if (this.layout === 'town') { const m = Math.min(this.w, this.h), kx = m / this.w, ky = m / this.h, step = this.townS(X) * (Math.round(mix(2, 7, this.fine)) + 1.7) * Math.SQRT1_2; spots = []; for (let u = -14; u <= 14; u++) for (let v = -14; v <= 14; v++) { const px = (u - v) * step * kx, py = (u + v) * step * .57735 * ky; const m2 = this.view === 'iso' ? 1.12 : 1.45; if (Math.abs(px) < m2 && Math.abs(py) < m2) spots.push([u, v, Math.hypot(px, py)]); } spots.sort((a, b) => a[2] - b[2]); }
    const total = spots ? Math.min(this.small ? 42 : 80, spots.length) : this.layout === 'repeat' ? 1 : Math.min(this.small ? 42 : 80, X * Y); for (let i = 0; i < total; i++) { const f = this.shapeUp(); f.used++; this.cells.push({ form: f, born: this.time - 1.5 + this.dice() * 1.4, spin: 0, to: 0, i, u: spots?.[i][0], v: spots?.[i][1] }); }
  }
  /** How big a town has to be for this many across. */
  townS(X) { const m = Math.min(this.w, this.h); return this.w / m * 2 / (X * (Math.round(mix(2, 7, this.fine)) + 1.7) * Math.SQRT2); }
  /** Some of them are taken away and others built in their place. */
  swap(p = 1) { if (this.shape !== 'built' || !this.cells.length) return; const n = this.layout === 'one' || this.layout === 'repeat' ? 1 : Math.max(1, Math.round(this.cells.length * .14 * p)); for (let k = 0; k < n; k++) { const c = this.cells[Math.floor(this.bdice() * this.cells.length)]; if (this.time - c.born < 1.1 && n > 1) continue; this.drop(c.form); c.form = this.shapeUp(); c.form.used++; c.born = this.time; } }
  quarter() { for (const c of this.cells) if (this.cells.length < 2 || this.dice() < .3) c.to += Math.PI / 2 * (this.dice() < .8 ? 1 : -1); }
  drawBuilt(vp, eye, deep) {
    const gl = this.gl, e = this.ear, k = this.react, size = Math.round(mix(2, 7, this.fine)) + 1, m = Math.min(this.w, this.h), [X, Y] = this.across, low = clamp(e.low * k, 0, 1.5), hit = clamp(e.hit * k, 0, 1.5), t = this.time * this.speed, part = this.layout === 'town', flat = !part, cw = this.w / X, ch = this.h / Y;
    /* the edge of one block on the screen: a shape this many blocks across has to fit where it goes */
    const L = part ? 0 : Math.max(4, this.layout === 'one' ? Math.min(this.w, this.h * .92) / (size * 1.78) : this.layout === 'repeat' ? cw * .9 / ((this.cells[0].form.box[0] + this.cells[0].form.box[2]) * .8660254) : Math.min(cw, ch * .94) / (size * 1.82)) * this.zoom, big = part ? 1 : L / (m / 2) / Math.sqrt(2 / 3), gap = Math.max(0, this.thick - .06) ** 1.5 * (.1 + low * .8 + hit * .25);
    const list = []; if (this.layout === 'repeat') { const c = this.cells[0], [w, h, d] = c.form.box, row = (h * .62 + (w + d) * .5) * L / this.h, n = Math.ceil(.5 / row) + 1; for (let y = n; y >= -n; y--) for (let x = -1; x <= X; x++) list.push([c, ((x + .5 + (y & 1 ? .5 : 0)) / X) * 2 - 1, y * row * 2, x + y * 3]); } else if (part) for (const c of this.cells) list.push([c, c.u * (size + .7), c.v * (size + .7), c.i]); else for (const c of this.cells) list.push([c, ((c.i % X + .5) / X) * 2 - 1, 1 - ((Math.floor(c.i / X) + .5) / Y) * 2, c.i]);
    const q = 1 - Math.exp(-Math.min(.05, this.dt) * 7 * Math.max(.4, this.speed)); for (const c of this.cells) c.spin = mix(c.spin, c.to, q); const span = Math.max(3, size), looks = Object.keys(LOOKS), both = (P, u) => { gl.useProgram(P.p); gl.uniformMatrix4fv(u.vp, false, vp); }, each = (u, [c, a, b, n]) => { const f = c.form, w = this.wave(a, b); gl.uniform3f(u.mid, ...f.mid); gl.uniform1f(u.spin, c.spin); gl.uniform1f(u.gap, gap * (1 + w)); gl.uniform1f(u.grow, clamp((this.time - c.born) * 1.25 * Math.max(.5, this.speed), 0, 1.01)); gl.uniform1f(u.scr, 1); if (part) { gl.uniform1f(u.big, 1); gl.uniform3f(u.at, a, f.mid[1] - this.low + w * .9, b); gl.uniform2f(u.off, 0, 0); } else { const [bw, bh, bd] = f.box, wide = (bw + bd) * .866, fit = this.layout === 'repeat' ? 1 : Math.min(1, size * 1.76 / wide, size * 1.7 / (bh + (bw + bd) / 2)); gl.uniform1f(u.big, big * fit * (1 + w * .1 + (this.layout === 'one' ? hit * .03 : 0))); gl.uniform3f(u.at, 0, 0, 0); gl.uniform2f(u.off, a, b); } return f; };
    { const { p, u } = this.pg; both(this.pg, u); gl.uniform3f(u.span, span, span, span); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.old); gl.uniform1i(u.old, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.front); gl.uniform1i(u.front, 0); gl.uniform1f(u.depth, deep); gl.uniform1f(u.head, this.head); gl.uniform1f(u.part, this.part); gl.uniform1i(u.look, looks.indexOf(this.look)); gl.uniform3fv(u.pal, this.colors.flat()); gl.uniform2f(u.size, this.w, this.h); gl.uniform1f(u.dim, lum(this.colors[4]) > .5 ? .82 : 1); gl.uniform2f(u.crop, Math.min(1, 1 / this.face), Math.min(1, this.face)); for (const l of list) { const f = each(u, l); gl.bindVertexArray(f.tv); gl.drawArrays(gl.TRIANGLES, 0, f.nt); } }
    if (this.wire || this.look === 'line') { const { p, u } = this.pr; both(this.pr, u); gl.uniform3f(u.eye, ...eye); gl.uniform2f(u.size, this.w, this.h); gl.uniform1f(u.px, Math.max(1.5, part ? m / 440 : clamp(L * .06, Math.max(1.5, m / 640), m / 210))); gl.uniform3f(u.ink, ...this.colors[4]); this.pencil(u); for (const l of list) { const f = each(u, l); gl.bindVertexArray(f.lv); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, f.nl); } }
    return L;
  }
  /** Lines as if by hand: every end a little off, and drawn again six times a second. */
  pencil(u) { const gl = this.gl; gl.uniform1f(u.wob, this.rough ? Math.min(this.w, this.h) / 380 : 0); gl.uniform1f(u.tick, Math.floor(this.time * 6)); }

  /* ---------- boards of rolling pieces (rolling.js) ---------- */
  /** How many steps across and up a board is, and how many boards there are. */
  settleBoards() {
    const one = this.layout === 'one', town = this.layout === 'town', tall = this.h > this.w * 1.2, wide = this.w > this.h * 1.2, n = Math.round(mix(1, 5, this.many)), X = one || town ? 1 : Math.max(1, tall ? n : wide ? n + 2 : n + 1), Y = one || town ? 1 : Math.max(1, Math.round(X * this.h / this.w / (tall ? 1.1 : 1)));
    let N = Math.round(one ? mix(3, 7, this.fine) : mix(3, 5, this.fine)), L = 0, inside = null; if (town) { L = this.w / (mix(11, 4, 1 - this.many) * 1.35) * Math.max(.5, this.zoom) * Math.max(1, this.h / this.w * .62); L = Math.max(L, Math.max(this.w, this.h) / 24); N = Math.min(26, Math.ceil((this.w / 1.732 + this.h) / L) + 3); const a = this.w / L / 2 + 1.5, b = this.h / L / 2 + 1.8; inside = (x, z) => Math.abs(x - z) * .866 < a && Math.abs(x + z) * .5 < b; }
    const H = town ? 4 : Math.max(2, Math.round(N * .6)), key = ['r', this.layout, N, X, Y, one ? Math.round(this.many * 10) : '', town ? [this.w / this.h, L / this.w].map(v => v.toFixed(2)) : ''].join(); this.across = [X, Y]; if (key === this.set) return; this.clear(); this.set = key; this.grid = { N, H, L };
    for (let i = 0, all = this.layout === 'repeat' ? 1 : Math.min(this.small ? 12 : 24, X * Y); i < all; i++) { const b = new Board({ N, H, fill: one ? mix(.45, 1.5, this.many) : town ? 1 : .85, dice: this.bdice, inside }); /* they are there already when it starts, apart from the last few */ b.time = 1.1 + Math.min(3, b.pieces.length * .05); this.boards.push(b); }
  }
  /** Sets some of the pieces going. */
  roll(n = 1) { let did = 0; for (const b of this.boards) { const k = this.layout === 'town' ? Math.ceil(b.pieces.length / 10 * n) : n; if (this.boards.length > 1 && n < 3 && this.bdice() < .35) continue; did += b.go(k); } this.rolled = this.time; return did; }
  kind(p) { let f = this.kinds.get(p.key); if (!f) { const [w, h, d] = p.dims; f = this.load(Forms.mesh({ blocks: [], shapes: [{ t: p.t, x: 0, y: 0, z: 0, w, d, h, axis: p.t === 'box' ? 'z' : 'y', turn: 0, c: 0 }] }), this.pq, this.pk); this.kinds.set(p.key, f); } return f; }
  drawBoards(vp, eye, deep) {
    const gl = this.gl, e = this.ear, k = this.react, { N, H } = this.grid, [X, Y] = this.across, m = Math.min(this.w, this.h), cw = this.w / X, ch = this.h / Y, wide = N * 1.7320508, high = N + H, lay = this.layout, hit = clamp(e.hit * k, 0, 1.5), low = clamp(e.low * k, 0, 1.5), apart = Math.max(0, this.thick - .06) ** 1.4 * (.12 + low * .6 + hit * .2);
    let L = lay === 'town' ? this.grid.L : (lay === 'one' ? Math.min(this.w * .84 / wide, this.h * .74 / high) : lay === 'repeat' ? cw / wide : Math.min(cw * .9 / wide, ch * .86 / high)) * this.zoom; /* never more pieces than a phone can draw */ if (lay === 'repeat') L = Math.max(L, Math.sqrt(this.w * this.h * this.boards[0].pieces.length / (wide * (H + N / 2) * (this.small ? 130 : 240)))); const big = L / (m / 2) / Math.sqrt(2 / 3), list = [], q = Math.min(.05, this.dt);
    for (const b of this.boards) { b.step(q * clamp(this.speed, .2, 2.4)); for (const p of b.pieces) p.now = b.pose(p); } if (lay === 'repeat') { const px = wide * L, py = (H + N / 2) * L, nx = Math.ceil(this.w / px / 2) + 1, ny = Math.ceil(this.h / py / 2) + 1; for (let y = ny; y >= -ny; y--) for (let x = -nx; x <= nx; x++) { const a = (x + (y & 1 ? .5 : 0)) * px, b = y * py; if (Math.abs(a) < (this.w + px) / 2 && Math.abs(b) < (this.h + high * L) / 2) list.push([this.boards[0], a / this.w * 2, b / this.h * 2]); } } else this.boards.forEach((b, i) => list.push([b, ((i % X + .5) / X) * 2 - 1, 1 - ((Math.floor(i / X) + .5) / Y) * 2]));
    const both = P => { gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.vp, false, vp); gl.uniform1f(P.u.scr, 1); gl.uniform1f(P.u.gap, 1); }, rot = (u, R) => gl.uniformMatrix3fv(u.rot, true, R), each = (P, draw) => { const u = P.u; for (const [b, x, y] of list) { const w = lay === 'town' ? 0 : this.wave(x, y); gl.uniform2f(u.off, x, y); gl.uniform1f(u.big, big * (1 + w * .07 + (lay === 'one' ? hit * .02 : 0))); for (const p of b.pieces) { const s = p.now; if (s.k <= 0) continue; const f = this.kind(p), at = s.c.map((v, i) => (v - (i === 1 ? H : N) / 2) * (1 + apart)); if (lay === 'town') at[1] += this.wave(at[0] / N * 2, at[2] / N * 2) * .7; gl.uniform3f(u.mid, ...f.mid); gl.uniform3f(u.at, ...at); rot(u, s.R); draw(f, p); } } };
    /* every draw here is one piece, so its ink is set for it */
    const { u } = this.pq; both(this.pq); gl.uniform3f(u.span, 3, 3, 3); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.old); gl.uniform1i(u.old, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.front); gl.uniform1i(u.front, 0); gl.uniform1f(u.depth, deep); gl.uniform1f(u.head, this.head); gl.uniform1f(u.part, this.part); gl.uniform1i(u.look, Object.keys(LOOKS).indexOf(this.look)); gl.uniform2f(u.size, this.w, this.h); gl.uniform1f(u.dim, lum(this.colors[4]) > .5 ? .82 : 1); gl.uniform2f(u.crop, Math.min(1, 1 / this.face), Math.min(1, this.face)); const inks = [0, 1, 2].map(i => [0, 1 + i, 1 + (i + 1) % 3, 1 + (i + 2) % 3, 4].flatMap(j => this.colors[j]));
    /* looked at as a window, the room the pieces have is clear too */
    if (this.look === 'window' && (lay === 'one' || lay === 'sheet')) { const f = this.kind({ t: 'box', dims: [N, H, N], key: `room${N},${H}` }); gl.disable(gl.DEPTH_TEST); gl.uniform3fv(u.pal, inks[0]); gl.uniform3f(u.mid, ...f.mid); gl.uniform3f(u.at, 0, 0, 0); rot(u, [1, 0, 0, 0, 1, 0, 0, 0, 1]); gl.bindVertexArray(f.tv); for (const [, x, y] of list) { gl.uniform2f(u.off, x, y); gl.uniform1f(u.big, big * (1 + this.wave(x, y) * .07 + (lay === 'one' ? hit * .02 : 0))); gl.drawArrays(gl.TRIANGLES, 0, f.nt); } gl.enable(gl.DEPTH_TEST); }
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.2, 2); each(this.pq, (f, p) => { gl.uniform3fv(u.pal, inks[p.ink]); gl.bindVertexArray(f.tv); gl.drawArrays(gl.TRIANGLES, 0, f.nt); }); gl.disable(gl.POLYGON_OFFSET_FILL);
    if (this.wire || this.look === 'line') { const r = this.pk.u; both(this.pk); gl.uniform3f(r.eye, ...eye); gl.uniform2f(r.size, this.w, this.h); gl.uniform1f(r.px, clamp(L * .05, Math.max(1.5, m / 420), m / 190)); gl.uniform3f(r.ink, ...this.colors[4]); this.pencil(r); each(this.pk, f => { gl.bindVertexArray(f.lv); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, f.nl); }); }
  }

  /* ---------- the picture ---------- */
  cutTo() {
    const r = this.dice, n = this.items.length; if (!n) return; let i = Math.floor(r() * n); if (n > 1 && i === this.last) i = (i + 1) % n; this.last = i; const it = this.items[i], close = it.kind === 'cut' ? mix(1.9, 3.4, r()) : it.kind === 'film' ? mix(1, 1.5, r()) : mix(1.15, 2.6, r()), runs = it.n / it.run, spot = () => (it.kind === 'cut' ? mix(.36, .64, r()) : mix(.3, .7, r()));
    let f = this.fault; if (f === 'mixed') { const x = r(); f = x < .6 ? 'none' : x < .76 ? 'dots' : x < .88 ? 'torn' : x < .95 ? 'two' : 'heat'; }
    this.shot = { it, from: [spot(), spot(), close], to: [spot(), spot(), close * mix(.8, 1.3, r())], at: this.time, off: Math.floor(r() * runs) * it.run, start: r() * it.run, way: r() < .85 ? 1 : -1, fault: FAULT.indexOf(f), sd: Math.floor(r() * 900), under: this.colors[1 + Math.floor(r() * 3)] }; this.sinceCut = 0; if (this.filled && this.time - (this.swapped ?? -9) > (this.layout === 'one' ? 1.7 : .5)) { this.swapped = this.time; this.swap(); }
  }
  /** One frame of the picture, into whatever is being drawn to. */
  frame(w, h) {
    const gl = this.gl, s = this.shot, { u, p } = this.pf, it = s.it, age = (this.time - s.at) * this.speed, k = 1 - Math.exp(-age * .22), c = s.from.map((v, i) => mix(v, s.to[i], k)); gl.viewport(0, 0, w, h); gl.useProgram(p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, it.tex);
    /* a moment from a video runs there and back, so it never jumps; an old film is a loop already */
    let f = 0; if (it.n > 1) { const x = s.start + age * it.fps * s.way; if (it.mine) { const m = it.run * 2 - 2, y = ((x % m) + m) % m; f = s.off + Math.round(y < it.run ? y : m - y) % it.run; } else f = ((Math.floor(x) % it.n) + it.n) % it.n; }
    const S = it.w / it.h, A = this.face, z = 1 / c[2], hx = (A > S ? 1 : A / S) * z / 2, hy = (A > S ? S / A : 1) * z / 2, fx = it.w / it.sw, fy = it.h / it.sh;
    gl.uniform4f(u.crop, mix(hx, 1 - hx, c[0]), mix(hy, 1 - hy, c[1]), hx, hy); gl.uniform4f(u.cell, (f % it.cols) * fx, Math.floor(f / it.cols) * fy, fx, fy); gl.uniform2f(u.eps, 1 / it.w, 1 / it.h); gl.uniform2f(u.lev, ...it.levels); gl.uniform1i(u.fault, s.fault); gl.uniform1f(u.sd, s.sd); gl.uniform1f(u.amt, clamp(this.ear.high * this.react)); gl.uniform1f(u.real, this.real); gl.uniform1f(u.tick, this.time); gl.uniform1f(u.face, A); gl.uniform3f(u.under, ...s.under); gl.uniform3fv(u.ramp, this.ramp); gl.uniform1i(u.src, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  layer() { const gl = this.gl; this.head = (this.head + 1) % LAYERS; gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.old, 0, this.head); this.frame(...this.was); }
  /** A past for the first picture, so that nothing starts out as an empty box. */
  fill() { const gl = this.gl, t = this.time; gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.bindVertexArray(this.flat); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); let n = 0; for (let i = 0; i < LAYERS; i++) { this.time = t - (LAYERS - i) / 22; if (this.shot.at > this.time) this.shot.at = this.time; if (n++ > 7 + this.dice() * 26) { this.cutTo(); n = 0; } this.layer(); } this.time = t; this.cutTo(); this.filled = true; gl.bindFramebuffer(gl.FRAMEBUFFER, null); }

  /* ---------- what sound does ---------- */
  move() { const r = this.dice; this.nook = { x: r() < .5 ? -1 : 1, y: r() < .5 ? -1 : 1, w: mix(.24, .62, r()), h: mix(.2, .6, r()), d: mix(.3, .95, r()), out: mix(.12, .5, r()), at: this.time, next: this.time + mix(2.4, 6, r()) / this.speed }; }
  ring(p) { const r = this.dice; this.rings.push({ x: (r() - .5) * 1.4, y: (r() - .5) * 1.4, at: this.time, p }); if (this.rings.length > 5) this.rings.shift(); }
  /** How much a place is moved by the rings going out from past hits. */
  wave(x, y) { let v = 0; for (const o of this.rings) { const t = this.time - o.at, d = Math.hypot(x - o.x, y - o.y) - t * 1.5; v += o.p * Math.exp(-d * d * 14 - t * 1.3); } return Math.min(v, 1.1); }

  /* ---------- the shapes: each fills in the boxes and says how big it is ---------- */
  put(x, y, z, hx, hy, hz, rot, mode, tx, ty, tz, tw, sx, sy, sz, sw) { if (this.n < this.MOST) this.box.set([x, y, z, rot, hx, hy, hz, mode, tx, ty, tz, tw, sx, sy, sz, sw], this.n++ * 16); }
  build() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const e = this.ear, k = this.react, t = this.time * this.speed, low = clamp(e.low * k, 0, 1.6), hit = clamp(e.hit * k, 0, 1.6), mid = clamp(e.mid * k, 0, 1.6), A = this.face; this.n = 0; this.nookBox = null; this.wires = []; const S = this;
    if (S.shape === 'block') {
      const H = 1, W = A, D = mix(.22, .95, this.thick), g = 1 + low * .035; if (!this.nook || this.time > this.nook.next) this.move();
      const n = this.nook, a = this.nookNow ||= { ...n }, q = 1 - Math.exp(-Math.min(.05, this.dt) * 5.5 * this.speed); for (const key of ['x', 'y', 'w', 'h', 'd', 'out']) a[key] = mix(a[key], n[key], q); const big = 1 + hit * .16, cw = W * a.w * big, ch = H * a.h * big, cd = D * a.d * big, c = [a.x * (W - cw + cw * a.out * 1.3), a.y * (H - ch + ch * a.out), D - cd + cd * a.out * .7];
      S.put(0, 0, 0, W * g, H * g, D * g, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0); this.nookBox = { c, h: [cw, ch, cd], bc: [0, 0, 0], bh: [W * g, H * g, D * g] }; this.wires.push([c, [cw, ch, cd], 0, 1]); return [W, H, D];
    }
    if (S.shape === 'slabs') {
      const N = Math.round(mix(5, 22, this.fine)), W = A * .92, H = .92, open = mix(.5, 1.5, this.thick) * (.45 + low * .55), th = .5 * mix(.34, .8, this.thick) / N; for (let i = 0; i < N; i++) { const u = (i + .5) / N, z = (.5 - u) * 2 * (open + .1), w = this.wave((u - .5) * 1.5, 0), sx = Math.sin(t * .9 + i * .55) * .06 * (1 + mid * 2) + w * .12, sy = Math.cos(t * .7 + i * .8) * .035 * (1 + mid) + w * .16; S.put(sx, sy, z, W, H, th, 0, 0, 0, 0, i / N, 0, 1, 1, 1 / N, 0); }
      this.wires.push([[0, 0, 0], [W * 1.12, H * 1.12, open + .14], 0, .6]); return [W * 1.14, H * 1.1, mix(.5, 1.5, this.thick) * .7 + .1];
    }
    if (S.shape === 'cubes') {
      const m = Math.min(this.w, this.h), ax = this.w / m, ay = this.h / m, u = mix(.62, .17, this.fine) * this.zoom, r = Math.ceil((Math.max(ax, ay) * 1.7) / u) + 1, c45 = Math.SQRT1_2, wires = []; for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) { const x = i * u, z = j * u, y = -(i + j) * u, px = (x - z) * c45, py = y * Math.cos(ISO) - (x + z) * c45 * Math.sin(ISO); if (Math.abs(px) > ax + u || Math.abs(py) > ay + u) continue; const w = this.wave(px, py), d = Math.abs(((i * 7 + j * 13) % 11 + 11) % 11) / 11, s = clamp(1 - Math.max(0, w - .3) * .75 - (low * .05 + .005) * (.5 + .5 * Math.sin(t * 2 + d * TAU)), .25, 1); S.put(x, y, z, u / 2 * s, u / 2 * s, u / 2 * s, 0, 2, 0, 0, d * .1 * this.thick + clamp(w) * .5, 0, 0, 0, 0, .14 + .3 * this.thick); if (s < .74 && wires.length < 7) wires.push([[x, y, z], [u / 2, u / 2, u / 2], 0, .9]); } this.wires = wires; return null;
    }
    if (S.shape === 'city') {
      const N = Math.round(mix(7, 29, this.fine)), tall = mix(.25, .95, this.thick) * (.55 + low * .6); for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const x = ((i + .5) / N - .5) * 2, z = ((j + .5) / N - .5) * 2, w = this.wave(x, z), g = .94; S.put(x, -.35 + tall, z, g / N, tall, g / N, 0, 1, i / N, j / N, 0, 1.05 + w * .8, 1 / N, 1 / N, .42, 0); }
      const top = mix(.25, .95, this.thick) * 1.1; this.wires.push([[0, -.35 + top, 0], [1.02, top, 1.02], 0, .55]); return [1, .55, 1];
    }
    if (S.shape === 'stairs') {
      const N = Math.round(mix(4, 15, this.fine)); for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const a = i / (N - 1), b = j / (N - 1), w = this.wave(a * 2 - 1, b * 2 - 1), up = clamp(.1 + .9 * (1 - (a + b) / 2) + (low * .16 * Math.sin(t * 2.2 + (a + b) * 5)) + w * .28, .06, 1.25), H = up * .92, x = ((i + .5) / N - .5) * 2, z = ((j + .5) / N - .5) * 2; S.put(x, -.92 + H, z, 1 / N, H, 1 / N, 0, 0, i / N, 1 - H / .92, 1 - (j + 1) / N, 0, 1 / N, H / .92, 1 / N, 0); }
      this.wires.push([[0, 0, 0], [1.02, .95, 1.02], 0, .55]); return [1, .95, 1];
    }
    if (S.shape === 'tower') {
      const N = Math.round(mix(5, 26, this.fine)), W = A * .86, D = W * mix(.5, 1.1, this.thick), bend = Math.sin(t * .35) * 1.5 + low * .3; for (let i = 0; i < N; i++) { const u = (i + .5) / N, w = this.wave(0, u * 2 - 1), g = 1 + w * .28 + Math.sin(t * 1.4 + i * .7) * .03 * (1 + mid * 2); S.put(0, 1 - 2 * u, 0, W * g, .93 / N, D * g, (u - .5) * bend + w * .3, 0, 0, i / N, 0, 0, 1, 1 / N, 1, 0); }
      this.wires.push([[0, 0, 0], [W * 1.05, 1.02, D * 1.05], bend * .5 * Math.sin(t * .5), .6]); return [W * 1.1, 1, D * 1.1];
    }
    /* a corridor: the picture is at the far end, and its edges come out past you */
    const L = 3.4; S.put(0, 0, 0, A, 1, L, 0, 4, 0, 0, 0, 0, 1, 1, 1, 0); for (const o of this.rings) { const x = (this.time - o.at) * 1.6 * this.speed; if (x < 2) this.wires.push([[0, 0, -L + x * L], [A * .985, .985, .02], 0, .8]); } return null;
  }

  /* ---------- where it is seen from ---------- */
  camera(size) {
    const m = Math.min(this.w, this.h), kx = m / this.w, ky = m / this.h, t = this.time * this.speed, hit = this.ear.hit * this.react;
    if (this.shape === 'hall') { const sx = Math.sin(t * .31) * .28 + this.hand[0] * .2, sy = Math.sin(t * .23) * .22 - this.hand[1] * .2, f = 1.15 * this.zoom, A = this.face, zc = 3.1, r = Math.sin(t * .17) * .07 + hit * .012, c = Math.cos(r), s = Math.sin(r), X = f / A * .98, Y = f * .98; return new Float32Array([X * c, Y * s * A, 0, 0, -X * s / A, Y * c, 0, 0, 0, 0, -1.01, -1, -sx * X * c, -sy * Y, zc * 1.01 - .1, zc]); }
    let yaw = Math.PI / 4, pitch = ISO, roll = 0, near = 0; const cubes = this.shape === 'cubes';
    if (!cubes) { if (this.view === 'swing') { yaw = Math.sin(t * .37) * .82 + .1; pitch = Math.sin(t * .29 + 1) * .55; near = .17; } else if (this.view === 'turn') { yaw = t * .28; pitch = .42 + Math.sin(t * .2) * .22; near = .12; } else if (this.view === 'tumble') { yaw = t * .4; pitch = Math.sin(t * .27) * 1.1; roll = Math.sin(t * .19) * .7; near = .17; } if (this.shape === 'built' && this.layout === 'town') { /* a town is looked down on: from the side it is a thin strip */ if (this.view === 'swing') { yaw = Math.PI / 4 + Math.sin(t * .37) * .34; near = 0; } pitch = ISO + Math.sin(t * .29 + 1) * .17; roll *= .3; near = Math.min(near, .06); } yaw += this.hand[0]; pitch = clamp(pitch + this.hand[1], -1.5, 1.5); }
    let s = 1; if (size) { const [x, y, z] = size, wide = Math.hypot(x, z), high = y * Math.cos(ISO) + wide * .5; s = (this.shape === 'built' ? this.townS(this.across[0]) : Math.min(.94 / kx / wide, .9 / ky / high)) * (1 - near * .75) * this.zoom * (1 + hit * .025); }
    /* a town is many units across: keep all of it between near and far */
    const far = this.shape === 'built' && this.layout === 'town' ? 2.4 / ((Math.max(1, ...this.cells.map(c => Math.hypot(c.u, c.v))) + 1) * (Math.round(mix(2, 7, this.fine)) + 1.7)) : 1;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll), X = [cy, 0, -sy], Y = [-sy * sp, cp, -cy * sp], Z = [sy * cp, sp, cy * cp], R = X.map((v, i) => v * cr + Y[i] * sr), U = X.map((v, i) => Y[i] * cr - v * sr), o = new Float32Array(16);
    for (let i = 0; i < 3; i++) { o[i * 4] = R[i] * s * kx; o[i * 4 + 1] = U[i] * s * ky; o[i * 4 + 2] = -Z[i] * (cubes ? .02 : .24) * far; o[i * 4 + 3] = -Z[i] * near * far; } o[13] = this.lift; o[15] = 1; this.eye = Z; return o;
  }
  /** One block's edge on the screen, for the paper: the same as the shapes standing on it. */
  paperL() { const m = Math.min(this.w, this.h); if (this.shape === 'rolling') return m / 18; if (this.shape !== 'built') return this.shape === 'cubes' ? mix(.62, .17, this.fine) * this.zoom * m / 2 * Math.sqrt(2 / 3) : m / 16; const size = Math.round(mix(2, 7, this.fine)) + 1, [X, Y] = this.across; if (this.layout === 'town') return m / 18; return Math.max(4, this.layout === 'one' ? Math.min(this.w, this.h * .92) / (size * 1.78) : this.layout === 'repeat' ? this.w / X * .9 / ((this.cells[0].form.box[0] + this.cells[0].form.box[2]) * .8660254) : Math.min(this.w / X, this.h / Y * .94) / (size * 1.82)) * this.zoom; }
  /** Where the paper has a crossing, so that a shape alone on it sits on its lines. */
  paperO() { if (this.shape !== 'built' || this.layout !== 'one' || !this.cells[0]) return [0, 0]; const L = this.paperL(), [x, y, z] = this.cells[0].form.mid; return [-(x - z) * .8660254 * L, -(y - (x + z) * .5) * L]; }
  /** The edges of a box, as thin strips that are the same width near and far. */
  edges(vp, out, [c, h, rot, a]) {
    const s = Math.sin(rot), k = Math.cos(rot), px = Math.max(1.3, Math.min(this.w, this.h) / 420), P = []; for (let i = 0; i < 8; i++) { const x = (i & 1 ? 1 : -1) * h[0], y = (i & 2 ? 1 : -1) * h[1], z = (i & 4 ? 1 : -1) * h[2], p = [k * x + s * z + c[0], y + c[1], k * z - s * x + c[2]], q = [0, 1, 2, 3].map(r => vp[r] * p[0] + vp[4 + r] * p[1] + vp[8 + r] * p[2] + vp[12 + r]); if (q[3] < .05) return; P.push([q[0] / q[3], q[1] / q[3], q[2] / q[3] - .0012]); }
    for (let i = 0; i < 8; i++) for (const b of [1, 2, 4]) if (!(i & b)) { const p = P[i], q = P[i | b], dx = (q[0] - p[0]) * this.w, dy = (q[1] - p[1]) * this.h, l = Math.hypot(dx, dy) || 1, nx = -dy / l * px * 2 / this.w, ny = dx / l * px * 2 / this.h, v = [[p, 1], [p, -1], [q, 1], [q, 1], [p, -1], [q, -1]]; for (const [z, w] of v) out.push(z[0] + nx * w, z[1] + ny * w, z[2], a); }
  }

  draw(dt) {
    const gl = this.gl, e = this.ear; this.dt = dt; this.time += dt; this.sinceCut += dt; if (!this.items.length || !this.shot) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h); gl.clearColor(...this.colors[0], 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    /* a cut comes with a hit, never more than three a second */
    const wait = mix(3.4, .36, this.cuts ** .7) / clamp(this.speed, .6, 1.6); if (e.count !== this.seen) { this.seen = e.count; if (this.react > .05) { this.ring(.5 + e.power * .7 * Math.min(1.4, this.react)); if (this.cuts > .01 && this.sinceCut > wait) this.cutTo(); if (this.nook && this.time - this.nook.at > 1.1 && e.power > .62) this.move(); if (this.shape === 'built' && this.view === 'iso' && e.power > .45 && this.time - (this.turned || -9) > .7) { this.turned = this.time; this.quarter(); } if (this.shape === 'rolling') this.roll(e.power * this.react > .62 ? 2 : 1); } } /* and by themselves, when nothing is heard */ if (this.shape === 'rolling' && this.time - this.rolled > .72 / clamp(this.speed, .2, 2.4)) this.roll(1); if (this.cuts > .01 && this.sinceCut > wait * 3 + 1.5) this.cutTo();
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.bindVertexArray(this.flat); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); this.part += dt * 24 * this.speed; let n = 0; while (this.part >= 1) { this.part--; if (n++ < 4) this.layer(); }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.front, 0); this.frame(...this.now); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, this.front); gl.generateMipmap(gl.TEXTURE_2D); const hazy = this.back === 'blur' && this.shape !== 'cubes' && this.shape !== 'hall', F = this.face, S = this.w / this.h;
    if (hazy) { const { p, u } = this.pz; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.haze, 0); gl.viewport(0, 0, 128, 192); gl.useProgram(p); gl.uniform1i(u.src, 0); gl.uniform2f(u.a, Math.min(1, 1 / F), Math.min(1, F)); if (this.hazed) { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, 1 - Math.exp(-Math.min(.1, dt) * 6)); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); } gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND); this.hazed = true; gl.bindFramebuffer(gl.FRAMEBUFFER, null); } else this.hazed = false;
    gl.viewport(0, 0, this.w, this.h); const made = this.shape === 'built', rolling = this.shape === 'rolling'; if (made) this.settle(); if (rolling) this.settleBoards(); gl.bindVertexArray(this.flat); gl.useProgram(this.pb.p); gl.uniform1i(this.pb.u.hazy, hazy ? 1 : 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hazy ? this.haze : this.front); gl.uniform1i(this.pb.u.haze, 0); gl.uniform2f(this.pb.u.hz, Math.min(1, S / F) * .74, Math.min(1, F / S) * .74); gl.uniform3f(this.pb.u.ink, ...this.colors[0]); gl.uniform3f(this.pb.u.rule, ...this.colors[4]); gl.uniform1i(this.pb.u.paper, Object.keys(PAPERS).indexOf(this.paper)); gl.uniform1f(this.pb.u.flatly, this.made && this.look === 'line' ? 1 : 0); gl.uniform1f(this.pb.u.px, Math.max(1, Math.min(this.w, this.h) / 700)); gl.uniform1f(this.pb.u.L, this.paperL()); gl.uniform2f(this.pb.u.size, this.w, this.h); gl.uniform2f(this.pb.u.org, ...this.paperO()); const m = Math.max(this.w, this.h); gl.uniform2f(this.pb.u.a, this.w / m, this.h / m); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.clear(gl.DEPTH_BUFFER_BIT);
    if (made) { const tw = this.layout === 'town' ? this.across[0] * (Math.round(mix(2, 7, this.fine)) + 1.7) / 2 : 0, up = tw ? (Math.round(mix(2, 7, this.fine)) + 1) / 2 : 0; this.low = up; const vp = this.camera(tw ? [tw, up, tw] : null); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); this.drawBuilt(vp, this.eye, Math.round(mix(20, LAYERS - 6, .6))); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(null); return; }
    if (rolling) { const vp = this.camera(null); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); this.drawBoards(vp, this.eye, Math.round(mix(20, LAYERS - 6, .6))); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(null); return; }
    const size = this.build(), vp = this.camera(size), { p, u } = this.ps, many = this.n, nk = this.nookBox; if (nk) this.put(...nk.c, ...nk.h, 0, 3, ...nk.bc, 0, ...nk.bh, 0); const deep = Math.round(mix(14, LAYERS - 6, this.shape === 'hall' ? .9 : this.shape === 'cubes' ? .8 : .25 + this.thick * .7));
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.useProgram(p); gl.uniformMatrix4fv(u.vp, false, vp); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.old); gl.uniform1i(u.old, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.front); gl.uniform1i(u.front, 0); gl.uniform1f(u.depth, deep); gl.uniform1f(u.head, this.head); gl.uniform1f(u.part, this.part); gl.uniform1f(u.cut, nk ? 1 : 0); if (nk) { gl.uniform3f(u.cutC, ...nk.c); gl.uniform3f(u.cutH, ...nk.h); gl.uniform3f(u.boxC, ...nk.bc); gl.uniform3f(u.boxH, ...nk.bh); }
    gl.bindVertexArray(this.solid); gl.bindBuffer(gl.ARRAY_BUFFER, this.boxes); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.box, 0, this.n * 16); const at = i => { for (let k = 0; k < 4; k++) gl.vertexAttribPointer(this.ps.at('a' + k), 4, gl.FLOAT, false, 64, i * 64 + k * 16); };
    at(0); gl.cullFace(this.shape === 'hall' ? gl.FRONT : gl.BACK); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, many); if (nk) { gl.cullFace(gl.FRONT); at(many); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, 1); } gl.disable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    if (this.wire && this.wires.length) { const v = []; for (const w of this.wires) this.edges(vp, v, w); if (v.length) { gl.useProgram(this.pl.p); gl.uniform3f(this.pl.u.ink, ...this.colors[4]); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.bindVertexArray(this.lines); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineB); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLES, 0, v.length / 4); gl.depthMask(true); gl.disable(gl.BLEND); } }
    gl.bindVertexArray(null);
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
};
Object.assign(self.Blocks, { PALETTES, SHAPES, VIEWS, FAULTS, BEST, LAYOUTS, LOOKS, RAMPS, PAPERS, BACKS });
}
