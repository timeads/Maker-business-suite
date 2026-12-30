/* Redraw: the picture drawn again by hand, as it were: in lines, dots, letters or
   pieces, all of it following how light and what color the picture is. Like the
   glitch (glitch.js) it sits over whatever is up, and its settings are plain data.

     const d = Redraw({ small });                         // small: the lighter one, for phones
     d.hear(L, R, rate, dt);                              // moves the signals on
     ctx.drawImage(d.draw(canvas, dx, dt), 0, 0);         // `dx`: Redraw.fix({...})
     d.free();

   One style at a time. Flow lines are real ribbons, each one walked through a field a
   step at a time; every other style is one shader, a piece of STYLES. Nothing is kept from
   frame to frame but the time, so one of these can serve two pictures: hand `draw` the
   signals to go by. No random numbers but its own, so the same sound makes the same film. */
self.Redraw = (() => {
'use strict';
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), { MOST, SOURCES, patches, wired, moved } = Feedback;
const KNOBS = {
  fine: { name: 'Detail', at: 55, group: 'The drawing' }, weight: { name: 'Line weight', at: 45 }, reach: { name: 'Length, height', at: 50 }, turn: { name: 'Angle', at: 50, mid: 1 }, wander: { name: 'Wander', at: 25 }, move: { name: 'Movement', at: 25 },
  punch: { name: 'Contrast', at: 50, group: 'Color' }, color: { name: 'Picture’s color', at: 100 }, under: { name: 'Picture beneath', at: 0 }, strength: { name: 'Strength', at: 100 },
};
const STYLE = { flow: 'Flow lines', hatch: 'Crosshatch', engrave: 'Engraving', pencil: 'Pencil', contour: 'Contour map', waves: 'Ridges', dots: 'Halftone', print: 'Color print', stipple: 'Stipple', letters: 'Letters', tiles: 'Curved tiles', glass: 'Stained glass' };
const GROUND = { night: 'Black', paper: 'Paper', deep: 'The picture’s own' }, WHERE = { first: 'Before the other effects', last: 'After the other effects' };
const CHOICES = [['style', 'Drawn as', STYLE, true], ['ground', 'Drawn on', GROUND, true], ['where', 'With feedback or glitch on', WHERE]];
const START = { on: false, style: 'flow', ground: 'night', where: 'first', ...Object.fromEntries(Object.entries(KNOBS).map(([k, v]) => [k, v.at])) };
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
  hair: P('Windblown', { style: 'flow', fine: 62, weight: 34, reach: 62, wander: 42, move: 34 }, [['low', 'reach', 50], ['slow', 'turn', 30], ['kick', 'weight', 45]]),
  grass: P('Pen on paper', { style: 'flow', ground: 'paper', color: 0, fine: 78, weight: 22, reach: 34, wander: 22 }, [['mid', 'wander', 40], ['kick', 'reach', 40]]),
  etch: P('Etching', { style: 'hatch', ground: 'paper', color: 0, fine: 66, weight: 46, wander: 16 }, [['low', 'weight', 35], ['jump', 'turn', 14]]),
  money: P('Banknote', { style: 'engrave', ground: 'paper', color: 45, fine: 68, weight: 52, wander: 34, move: 30 }, [['mid', 'wander', 45], ['kick', 'weight', 30]]),
  sketch: P('Sketchbook', { style: 'pencil', ground: 'paper', color: 35, fine: 60, weight: 50 }, [['high', 'weight', 35], ['beat', 'wander', 40]]),
  map: P('Contour map', { style: 'contour', fine: 48, weight: 34, move: 45 }, [['low', 'punch', 35], ['kick', 'weight', 50]]),
  ridge: P('Mountain radio', { style: 'waves', color: 0, fine: 52, weight: 32, reach: 58, wander: 12 }, [['low', 'reach', 60], ['high', 'wander', 40]]),
  comic: P('Halftone', { style: 'dots', fine: 48, weight: 56, turn: 58 }, [['kick', 'weight', 45], ['slow', 'turn', 20]]),
  riso: P('Misprint', { style: 'print', ground: 'paper', fine: 52, weight: 52, wander: 46 }, [['beat', 'wander', 60], ['low', 'weight', 30]]),
  dust: P('Dust', { style: 'stipple', fine: 70, weight: 40, move: 40, wander: 34 }, [['high', 'wander', 50], ['low', 'weight', 45]]),
  code: P('Letters', { style: 'letters', fine: 52, weight: 50 }, [['low', 'punch', 45], ['jump', 'fine', 24]]),
  pipes: P('Curved tiles', { style: 'tiles', fine: 50, weight: 54, move: 36 }, [['kick', 'weight', 45], ['mid', 'wander', 30]]),
  chapel: P('Stained glass', { style: 'glass', fine: 44, weight: 42, move: 40, wander: 40 }, [['kick', 'weight', 50], ['slow', 'fine', 14]]),
};
/** Something nobody chose. */
function surprise(rnd = Math.random) {
  const any = l => l[Math.floor(rnd() * l.length)], r = (a, b) => Math.round(a + rnd() * (b - a)), mix = l => l.map(x => [rnd(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]), from = mix(Object.keys(SOURCES)), to = mix(['fine', 'weight', 'reach', 'turn', 'wander', 'punch']).slice(0, r(2, 3));
  return wired({ ...START, on: true, style: any(Object.keys(STYLE)), ground: any(['night', 'night', 'paper', 'deep']), fine: r(32, 80), weight: r(28, 68), reach: r(25, 85), turn: r(25, 75), wander: r(5, 70), move: r(10, 60), punch: r(42, 72), color: any([0, 40, 100, 100, 100]), under: rnd() < .2 ? r(10, 40) : 0 }, to.map((k, i) => [from[i], k, (rnd() < .2 ? -1 : 1) * r(k === 'turn' ? 10 : 22, k === 'fine' || k === 'turn' ? 26 : 60)]));
}

/* ---------- the shaders ---------- */
const VERT = '#version 300 es\nout vec2 v;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);v=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
const COMMON = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
uniform sampler2D pic,more;uniform vec2 full;uniform float unit,fine,weight,reach,turn,wander,punch,color,under,strength,time,ground,top;
const vec3 Y=vec3(.299,.587,.114);const float PI=3.14159265;
uvec3 stir(uvec3 x){x=x*1664525u+1013904223u;x.x+=x.y*x.z;x.y+=x.z*x.x;x.z+=x.x*x.y;x^=x>>16u;x.x+=x.y*x.z;x.y+=x.z*x.x;x.z+=x.x*x.y;return x;}
vec3 rnd(float x,float y,float z){return vec3(stir(uvec3(ivec3(floor(vec3(x,y,z)))+70000)))/4294967296.;}
float soft(vec2 p,float s){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);return mix(mix(rnd(i.x,i.y,s).x,rnd(i.x+1.,i.y,s).x,f.x),mix(rnd(i.x,i.y+1.,s).x,rnd(i.x+1.,i.y+1.,s).x,f.x),f.y);}
vec2 roam(vec2 p){return vec2(soft(p+time*.31,1.)+.5*soft(p*2.1-time*.23,2.),soft(p.yx+7.3-time*.27,3.)+.5*soft(p.yx*2.1+time*.19,4.))-.75;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
vec3 get(vec2 x,float px){return textureLod(pic,x/full,log2(max(1.,px))).rgb;}          /* the picture round x, over about px pixels */
bool paper(){return ground>.5&&ground<1.5;}
float light(vec3 c){return clamp((dot(c,Y)-.42)*mix(.45,2.6,punch*punch*.9+punch*.1)*1.25+.42,0.,1.);}
float need(vec3 c){float l=light(c);return paper()?1.-l:l;}                             /* how much ink this part of the picture wants */
vec3 bed(){return paper()?vec3(.957,.937,.894):ground<.5?vec3(.028,.025,.045):textureLod(pic,vec2(.5),top).rgb*.3;}
vec3 dye(vec3 c){float m=max(c.r,max(c.g,c.b));vec3 k=paper()?pow(c,vec3(1.25))*min(1.,.72/max(m,.01)):c/max(m,.02)*mix(m,1.,.5);return mix(paper()?vec3(.09,.078,.12):vec3(.965,.95,.91),k,color);}
`;
const HEAD = COMMON + 'in vec2 v;out vec4 o;\nfloat edge(float d){return clamp(.5-d,0.,1.);}\n';
/* each works out `k`, how much ink is here, and `c`, its color. x is in pixels, S the size of one mark */
const FOOT = 'void main(){vec2 x=v*full;vec3 c=vec3(1.);float k=0.;ink(x,c,k);vec3 p=textureLod(pic,v,0.).rgb,b=mix(bed(),p,under);o=vec4(mix(p,mix(b,c,clamp(k,0.,1.)),strength),1.);}';
const STYLES = {
  hatch: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(17.,3.6,fine);k=0.;vec3 near=get(x,S*.6);c=dye(near);float n=need(near);vec2 w=x+roam(x/unit/70.)*wander*unit*34.;
    for(int i=0;i<4;i++){float at=.1+.2*float(i),a=turn+(i==0?.785:i==1?-.785:i==2?0.:1.571);vec2 q=rot(a)*w;float u=q.y/S,row=floor(u),t=smoothstep(at,at+.3,n+(rnd(row,float(i),5.).x-.5)*.16);
      t*=.55+.45*soft(vec2(q.x/unit/mix(14.,90.,reach),row*3.+float(i)*50.),6.)*1.6;k=max(k,edge(abs(fract(u)-.5)*S-S*mix(.05,.34,weight)*t)*step(.02,t));}}`,
  engrave: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(19.,4.,fine);vec3 near=get(x,S*.5);c=dye(near);float n=need(near),l=dot(get(x,unit*26.),Y)*.6+dot(get(x,unit*60.),Y)*.4;
    vec2 q=rot(turn)*x+roam(x/unit/150.)*wander*unit*110.;float u=(q.y+l*unit*mix(6.,95.,reach))/S,g=max(fwidth(u)*1.0,1e-4);float w=mix(.12,.62,weight)*mix(.12,1.25,n);
    k=edge((abs(fract(u)-.5)-w*.5)/g)*smoothstep(.015,.07,n);vec2 q2=rot(turn+1.05)*x;float u2=(q2.y-l*unit*30.*reach)/S,g2=max(fwidth(u2),1e-4);k=max(k,edge((abs(fract(u2)-.5)-w*.34)/g2)*smoothstep(.62,.8,n));}`,
  pencil: `void ink(vec2 x,out vec3 c,out float k){float e=unit*mix(3.4,1.1,fine),j=floor(time*2.);k=0.;c=dye(get(x,e*3.));
    for(int i=0;i<2;i++){vec2 q=x+(vec2(soft(x/unit/26.,20.+float(i)+j*3.),soft(x/unit/26.,30.+float(i)+j*3.))-.5)*unit*(3.+wander*22.);
      float a=light(get(q+vec2(e,0.),e)),b=light(get(q-vec2(e,0.),e)),d=light(get(q+vec2(0.,e),e)),f=light(get(q-vec2(0.,e),e));k=max(k,smoothstep(.06,mix(.75,.2,weight),length(vec2(a-b,d-f)))*(.95-.25*float(i)));}
    float n=need(get(x,unit*9.)),S=unit*4.4;vec2 q=rot(turn+.9)*x+roam(x/unit/90.)*unit*12.;float u=q.y/S,s=edge(abs(fract(u)-.5)*S-S*.42*weight*smoothstep(.25,1.,n+(soft(vec2(q.x/unit/50.,floor(u)),9.)-.5)*.5));k=max(k,s*.62*smoothstep(.3,.75,n));
    k*=.55+.75*soft(x/unit*1.1,12.);}`,
  contour: `float hill(vec2 x){float r=unit*13.,l=0.;for(int i=0;i<8;i++){float a=float(i)*.7854;l+=dot(get(x+r*vec2(cos(a),sin(a))*(mod(float(i),2.)*.5+.5),r),Y);}return clamp((l/8.-.42)*mix(.7,2.4,punch)+.42,-.2,1.2);}
    void ink(vec2 x,out vec3 c,out float k){float N=mix(4.,26.,fine),f=(hill(x)+(roam(x/unit/170.).x)*wander*.45)*N-time*1.4,g=length(vec2(dFdx(f),dFdy(f)));c=dye(get(x,unit*5.));
    float a=abs(fract(f+.5)-.5)/max(g,1e-5),five=1.-step(.5,mod(floor(f+.5),5.));k=edge(a-unit*mix(.35,2.6,weight)*(1.+five*1.1))*smoothstep(.0004,.004,g);}`,
  waves: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(30.,6.5,fine),w=unit*mix(.45,2.6,weight);vec2 mid=full*.5,q=rot(turn)*(x-mid);float y=q.y/S,b=floor(y);k=0.;c=vec3(1.);
    for(int i=9;i>=0;i--){float r=b-float(i),h[2];vec3 g;for(int j=1;j>=0;j--){vec2 p=vec2(q.x+float(j)*1.5*unit,(r+.5)*S);g=get(p*rot(turn)+mid,S*.9);
      float n=light(g),jig=(soft(vec2(p.x/unit/9.,r*7.),14.)+soft(vec2(p.x/unit/3.5+time*4.,r*7.),15.)-1.)*wander*1.4;h[j]=(r+.5+n*8.6*reach+jig*(.25+n))*S;}
      float s=(h[1]-h[0])/(1.5*unit),d=q.y-h[0];k=edge(abs(d)/sqrt(1.+s*s)-w*.5);c=dye(g);if(k>.02||d<0.)break;}}`,
  dots: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(30.,5.,fine);mat2 m=rot(turn);vec2 q=m*(x+roam(x/unit/90.)*wander*unit*46.)/S,g=floor(q);k=0.;c=vec3(0.);
    for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){vec2 h=g+vec2(i,j)+.5;vec2 at=(h*S)*m;vec3 p=get(at,S*.8);float r=sqrt(need(p))*mix(.3,.98,weight);float d=edge((distance(q,h)-r)*S)*step(.06,r);if(d>k){k=d;c=dye(p);}}}`,
  print: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(22.,4.4,fine);c=paper()?vec3(.957,.937,.894):bed();k=1.;vec3 one=vec3(0.);
    for(int i=0;i<3;i++){float a=turn+(i==0?.262:i==1?1.309:0.),f=float(i);vec2 slip=(rnd(f,3.,40.).xy-.5)*wander*unit*34.+vec2(sin(time*.7+f*2.1),cos(time*.6+f*1.7))*wander*unit*5.;mat2 m=rot(a);vec2 q=m*(x+slip)/S,g=floor(q);float d=0.;
      for(int s=0;s<4;s++){vec2 h=g+vec2(s&1,s>>1)+step(.5,q-g)-.5;vec3 p=get((h*S)*m,S*.7);float l=clamp((p[i]-.45)*mix(.7,2.2,punch)+.45,0.,1.);d=max(d,edge((distance(q,h)-sqrt(paper()?1.-l:l)*mix(.34,.92,weight))*S));}one[i]=d;}
    if(paper()){vec3 z=c;z*=mix(vec3(1.),vec3(.02,.62,.88),one.r);z*=mix(vec3(1.),vec3(.95,.14,.45),one.g);z*=mix(vec3(1.),vec3(1.,.86,.06),one.b);c=mix(mix(c,vec3(.09,.078,.12),max(one.r,max(one.g,one.b))*.9),z,color);}
    else c=min(vec3(1.),c+mix(vec3(dot(one,Y)),one,color));}`,
  stipple: `void ink(vec2 x,out vec3 c,out float k){k=0.;c=vec3(1.);vec2 w=x+roam(x/unit/60.)*wander*unit*40.;for(int L=0;L<2;L++){float f=float(L),S=unit*mix(13.,3.6,fine)*(1.+f*.63);vec2 q=rot(f*.6+turn)*w/S,g=floor(q);
    for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){vec2 h=g+vec2(i,j);vec3 r=rnd(h.x,h.y,60.+f);vec2 s=h+.5+(r.xy-.5)*.86;vec3 p=get(x+(s-q)*rot(f*.6+turn)*S,S*.7);float n=need(p),z=fract(r.z+time*.05),on=smoothstep(z,z+.07,n*n*1.12);float d=edge((distance(q,s)-mix(.1,.46,weight)*(.55+.6*n)*on)*S)*step(.05,on);if(d>k){k=d;c=dye(p);}}}}`,
  letters: `void ink(vec2 x,out vec3 c,out float k){vec2 S=unit*mix(30.,7.5,fine)*vec2(.62,1.);vec2 q=(x+roam(vec2(floor(x.y/S.y),2.))*vec2(wander*unit*90.,0.))/S,g=floor(q),f=q-g;vec3 p=get((g+.5)*S-roam(vec2(floor(x.y/S.y),2.))*vec2(wander*unit*90.,0.),S.y*.7);
    float n=need(p),i=clamp(floor(n*15.99+(rnd(g.x,g.y,floor(time*1.5)+70.).x-.5)*1.6*step(.05,n)),0.,15.);float a=textureLod(more,vec2((i+f.x)/16.,f.y),0.).r,w=mix(.72,.2,weight);k=smoothstep(w-.17,w+.17,a);c=dye(p);}`,
  tiles: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(58.,11.,fine);vec2 q=rot(turn)*(x+roam(x/unit/150.)*wander*unit*80.)/S,g=floor(q),f=q-g;vec3 r=rnd(g.x,g.y,80.),t=rnd(g.x,g.y,floor(time*.5+r.y)+81.);if(t.x>.5)f.x=1.-f.x;
    vec3 p=get(x,S*.4);float n=need(p),a=length(f),b=length(1.-f),d=min(abs(a-.5),abs(b-.5)),w=mix(.05,.36,weight)*mix(.12,1.,n);k=edge((d-w)*S)*smoothstep(.02,.08,n);float in_=edge((d-w*.42)*S)*step(3.*unit,w*S);k*=1.-in_*.85;c=dye(p);}`,
  glass: `void ink(vec2 x,out vec3 c,out float k){float S=unit*mix(84.,15.,fine);vec2 q=x/S,g=floor(q);float d1=9.,d2=9.;vec2 a=vec2(0.),b=a;vec3 id=vec3(0.);for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){vec2 h=g+vec2(i,j);vec3 r=rnd(h.x,h.y,90.);vec2 s=h+.5+(r.xy-.5)*.7+.32*wander*vec2(sin(time*1.1+r.x*6.28),cos(time*.9+r.y*6.28));float d=distance(q,s);if(d<d1){d2=d1;b=a;d1=d;a=s;id=r;}else if(d<d2){d2=d;b=s;}}
    float line=dot(q-(a+b)*.5,normalize(a-b+1e-5))*S;vec3 p=get(a*S,S*.6);float l=light(p);c=paper()?mix(vec3(l),p*(l+.12)/max(dot(p,Y),.05),color):mix(vec3(l),p*(l+.06)/max(dot(p,Y),.04),color);c=clamp(c*(.86+.28*id.z)+.05*soft(x/unit/7.,95.),0.,1.);k=1.-edge(line-unit*mix(.4,4.6,weight));}`,
};
/* flow lines. FIELD: which way to go at every point, along the edges in the picture and round the wind.
   WALK: one ribbon for each instance, every corner of it found by walking there from its start */
const FIELD = HEAD + `void main(){vec2 x=v*full;float r=unit*20.;vec2 g=vec2(light(get(x+vec2(r,0.),r))-light(get(x-vec2(r,0.),r)),light(get(x+vec2(0.,r),r))-light(get(x-vec2(0.,r),r)));
  float a=turn+.9+(soft(x/unit/190.+time*.22,1.)+.5*soft(x/unit/80.-time*.16,2.)-.75)*wander*9.+(dot(get(x,unit*30.),Y)-.4)*1.5;vec2 wind=vec2(cos(a),sin(a)),e=vec2(-g.y,g.x);if(dot(e,wind)<0.)e=-e;float m=length(e);vec2 d=normalize(mix(wind,e/max(m,1e-4),smoothstep(.05,.5,m)*.8)+1e-5);o=vec4(d*.5+.5,0.,1.);}`;
const BASE = HEAD + 'void main(){vec3 p=textureLod(pic,v,0.).rgb;o=vec4(mix(p,mix(bed(),p,under),strength),1.);}';
const WALK = COMMON + `uniform int segs;out float side;flat out vec3 tint;flat out float half_;out float fade;
void main(){float id=float(gl_InstanceID);vec2 s=fract(vec2(.5)+id*vec2(.7548776662,.5698402910));vec3 r=rnd(id,1.,200.);vec3 c=get(s*full,unit*3.);float n=need(c);
  gl_Position=vec4(9.,9.,9.,1.);side=0.;fade=0.;half_=0.;tint=vec3(0.);if(n<.03+r.x*.62)return;
  int j=gl_VertexID>>1;float len=unit*mix(12.,230.,reach*reach)*(.45+.9*r.y)/float(segs);vec2 x=s*full,d=vec2(1.,0.);for(int i=0;i<=j;i++){d=normalize(textureLod(more,x/full,0.).rg*2.-1.+1e-5);if(i<j)x+=d*len;}
  float t=float(j)/float(segs),w=unit*mix(.28,3.1,weight*weight*.6+weight*.4)*(.55+.7*n);half_=max(w*.5,.5);fade=min(1.,w)*smoothstep(0.,.08,t)*smoothstep(1.,.6,t);side=(float(gl_VertexID&1)*2.-1.)*(half_+1.);tint=dye(c);
  x+=vec2(-d.y,d.x)*side;gl_Position=vec4(x/full*2.-1.,0.,1.);}`;
const LINE = `#version 300 es
precision highp float;in float side;in float fade;flat in vec3 tint;flat in float half_;out vec4 o;uniform float strength;void main(){o=vec4(tint,clamp(half_+.5-abs(side),0.,1.)*fade*strength);}`;

function make({ small = false } = {}) {
  const canvas = document.createElement('canvas'), most = small ? 960 : 1920, ears = Feedback.Ears(), sig = ears.sig; let gl = null, pr, pic, field, type, W = 0, H = 0, time = 0, gone = false, lost = false;
  function program(vert, frag) { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i--; ) { const n = gl.getActiveUniform(p, i); u[n.name] = [gl.getUniformLocation(p, n.name), n.type]; } return { p, u }; }
  const tex = min => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  function start() {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); if (!gl) throw Error('webgl2'); pr = {}; type = null; W = H = 0; gl.bindVertexArray(gl.createVertexArray()); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); pic = tex(gl.LINEAR_MIPMAP_LINEAR);
    const t = tex(gl.LINEAR), f = gl.createFramebuffer(), n = small ? 128 : 224; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); field = { t, f, n };
  }
  /* sixteen letters from the emptiest to the fullest, in one row */
  function alphabet() { const c = Object.assign(document.createElement('canvas'), { width: 16 * 40, height: 64 }), g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, 64); g.fillStyle = '#fff'; g.font = '700 58px ui-monospace,Menlo,Consolas,monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; [...' .:-+=icoxaXR8W@'].forEach((x, i) => { g.save(); g.beginPath(); g.rect(i * 40, 0, 40, 64); g.clip(); g.fillText(x, i * 40 + 20, 33); g.restore(); }); const t = tex(gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); return t; }
  /* a computer can take its graphics back at any time. The next frame begins again from nothing */
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; lost = true; }); canvas.addEventListener('webglcontextrestored', () => { lost = false; });
  let base = {}; const VERTS = { WALK }, FRAGS = { FIELD, BASE, WALK: LINE };
  function pick(name, more, to) {
    const p = (pr[name] ||= program(VERTS[name] || VERT, FRAGS[name] || HEAD + STYLES[name] + FOOT)); gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null); gl.viewport(0, 0, to ? to.n : W, to ? to.n : H); gl.useProgram(p.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, more); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pic);
    for (const k in p.u) { const [l, t] = p.u[k], v = { ...base, pic: 0, more: 1 }[k]; if (v === undefined) continue; if (t === gl.FLOAT_VEC2) gl.uniform2f(l, ...v); else if (t === gl.FLOAT) gl.uniform1f(l, v); else gl.uniform1i(l, v); }
  }
  /** This picture, drawn again. `by`: signals from somewhere else to go by. */
  function draw(from, dx, dt, by = sig) {
    if (gone || lost) return from; if (!gl) start();
    const k = Math.min(1, most / Math.max(from.width, from.height)), w = Math.max(16, Math.round(from.width * k)), h = Math.max(16, Math.round(from.height * k)); if (w !== W || h !== H) { W = canvas.width = w; H = canvas.height = h; }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pic); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from); gl.generateMipmap(gl.TEXTURE_2D);
    const l = patches(dx), at = {}; for (const x in KNOBS) at[x] = moved(dx[x], x, l, by); this.at = at; time = (time + dt * 4 * (at.move / 100) ** 1.4) % 3600; const segs = small ? 20 : 34;
    base = { full: [W, H], unit: Math.max(1, Math.max(W, H) / 1100), time, segs, ground: Object.keys(GROUND).indexOf(dx.ground), top: Math.floor(Math.log2(Math.max(from.width, from.height))) }; for (const x of ['fine', 'weight', 'reach', 'wander', 'punch', 'color', 'under', 'strength']) base[x] = at[x] / 100; base.turn = (at.turn - 50) / 50 * Math.PI / 2;
    if (dx.style === 'flow') {
      pick('FIELD', null, field); gl.drawArrays(gl.TRIANGLES, 0, 3); pick('BASE', null); gl.drawArrays(gl.TRIANGLES, 0, 3); pick('WALK', field.t); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, segs * 2 + 2, Math.round((700 + 11000 * base.fine ** 1.8) * (small ? .5 : 1))); gl.disable(gl.BLEND);
    } else { if (dx.style === 'letters') type ||= alphabet(); pick(dx.style, dx.style === 'letters' ? type : null); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    return canvas;
  }
  return { canvas, sig, at: {}, hear: ears.hear, draw, free() { gone = true; try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (e) {} } };
}
return Object.assign(make, { KNOBS, CHOICES, SOURCES, PRESETS, START, MOST, STYLE, GROUND, WHERE, fix, patches, wired, surprise });
})();
