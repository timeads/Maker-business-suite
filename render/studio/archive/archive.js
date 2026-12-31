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
  Atlas: ['#e8e4da', '#c8202f', '#e0a21b', '#3f6d96', '#121212'],
  Fields: ['#f1ead6', '#2f7a4d', '#e8542a', '#f0bd2e', '#1a1c1a'],
  Harbor: ['#dfe6e6', '#f2542d', '#0e7c86', '#f5c65b', '#10202b'],
  Process: ['#ffffff', '#00a9ea', '#f2059f', '#fff000', '#0c0b10'],
  Riso: ['#f5f0e2', '#1466e0', '#ff4b62', '#ffd21f', '#17122e'],
  Press: ['#fffdf6', '#00a99a', '#ff5c1c', '#f4e200', '#2b0d3d'],
  Marigold: ['#ffc21a', '#e0281a', '#7a2a86', '#ff8f1f', '#1d0a24'],
  Persimmon: ['#dce8d8', '#f2501e', '#1f4a7a', '#f2a7bd', '#1a1a16'],
  Afterglow: ['#140329', '#b9ff2c', '#8d45ff', '#ff5fae', '#f4edff'],
  Glacier: ['#e4f0f4', '#0b6db3', '#ff6f4d', '#86c7d3', '#08202e'],
  Rust: ['#1a0f0a', '#dd5c2b', '#ebba74', '#4f8f8a', '#fbeedd'],
  Candy: ['#ffd3e2', '#dd1068', '#0097b8', '#ffcb33', '#2b0a2e'],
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
if(uSolid>0.?B.z<1.||m==2||m==3||m==4||m==6||m==11:B.z>=1.&&(m==1||(m>6&&m<11)))gl_Position=vec4(2,2,2,1);}`;
/* mode 0 a picture, 1 a block, 2 lettering, 3 a frame, 4 a grid of lines, 5 a pattern that repeats, 6 a dot,
   7 a window on a picture printed in four inks, 8 a pattern of square dots,
   9 a torn window on a picture, or on a flat ink: each row has slipped by itself,
   10 the whole sheet in columns of cells, each one row of a picture pulled into threads, under another picture's outline,
   11 a picture on a see-through pane with something wrong with it */
const FS = `#version 300 es
precision highp float;precision highp sampler2DArray;
in vec2 q;flat in float lod;flat in vec4 b,c,d,e;flat in vec2 sz;out vec4 o;uniform sampler2DArray uPics;uniform sampler2D uWave,uDots;uniform vec2 uFit[${N + TEXT}];uniform vec3 uInk[6];uniform float uPx,uSolid;
float lum(vec3 v){return dot(v,vec3(.3,.59,.11));}
float h(vec2 p){uvec2 v=uvec2(ivec2(floor(p)))*uvec2(1597334673u,3812015801u);uint n=(v.x^v.y)*1597334673u;n=(n^(n>>16))*2246822519u;n^=n>>13;return float(n>>8)/16777216.;}
/* e: the picture's width and height on the sheet, the sheet's shape, how fine the grain; d.w: which inks, 1 + 2 + 4 + 8 */
vec3 printed(vec2 at){vec2 u=abs(fract(at*.5+.5)*2.-1.),t=(u-.5)/e.xy+.5,g=fwidth(at);vec4 k=vec4(0),s=vec4(0);
if(t.x>0.&&t.y>0.&&t.x<1.&&t.y<1.){vec2 f=uFit[int(b.y+.5)];vec2 z=g/e.xy*f*float(textureSize(uPics,0).x);s=textureLod(uPics,vec3(t*f,b.y),max(0.,log2(max(z.x,z.y))));}
vec3 v=clamp((s.rgb-.5)*d.z+.5,0.,1.);float l=lum(v),most=max(v.r,max(v.g,v.b)),sat=most-min(v.r,min(v.g,v.b));v=clamp(mix(vec3(l),v,1.5),0.,1.);
vec3 w=mix(vec3(smoothstep(.95,.25,l),smoothstep(.62,.08,l)*.9+.16,smoothstep(.15,.6,l)*.75),1.-v,smoothstep(.1,.3,sat));float dark=min(w.x,min(w.y,w.z));k=vec4(w-dark*.35,smoothstep(.45,1.,dark))*smoothstep(.2,.8,s.a);
vec2 n=u*vec2(e.z,1)*e.w;float soft=clamp(g.y*e.w*256.*.16,.03,.5);vec4 grain=vec4(texture(uDots,n).r,texture(uDots,n+.37).g,texture(uDots,n+.71).b,texture(uDots,n+.13).a);
k=smoothstep(-soft,soft,k*(1.+2.*soft)-soft-grain);
if(u.y<.02||u.y>.98)k=vec4(0,0,0,1);else if(u.y<.045)k=vec4(0,1,0,0);else if(u.y>.955)k=vec4(1,0,0,0);else if(u.x<.03)k=vec4(0,1,0,0);else if(u.x>.97)k=vec4(1,0,0,0);else if(u.x<.06||u.x>.94)k=vec4(0,0,1,0);
int on=int(d.w+.5);k*=vec4(on&1,(on>>1)&1,(on>>2)&1,(on>>3)&1);vec3 paper=uInk[0],o=paper;
if(lum(paper)>.5){for(int i=0;i<4;i++)o*=mix(vec3(1),uInk[i+1],k[i]);}else{o=1.-o;for(int i=0;i<4;i++)o*=1.-uInk[i+1]*k[i]*.9;o=1.-o;}return o;}
/* d.x: ink instead of a picture, -1 for its own colors, or -2 less an ink for that ink and d.y; d.z: how tall a row is; d.w: how far rows slip; e.x: the moment; e.y: its seed; e.z: how many rows are smeared; e.w: 1 when the rows stand up */
vec4 torn(){vec2 u=q,s=sz;if(e.w>.5){u=u.yx;s=s.yx;}float y=u.y*s.y/d.z,big=floor(y/5.),row=floor(y),sd=e.y;
float slip=(h(vec2(big+sd,floor(e.x*.5+h(vec2(big,sd))*2.)))-.5)*step(.45,h(vec2(big,sd+3.)))+(h(vec2(row,sd+floor(e.x+h(vec2(row,sd))*4.)))-.5)*.5*step(.62,h(vec2(row,sd+9.)));slip=floor(slip*d.w*s.x/d.z)*d.z/s.x;
float x=u.x+slip,m=min(d.w,.8)*.5;if(x<m*.5||x>1.-m*.5)return vec4(0);
if(d.x>=0.)return vec4(uInk[int(d.x+.5)],1);
float run=h(vec2(floor(row/3.)+sd,floor(e.x*.25)+5.));if(run<e.z){float w=mix(.05,.3,h(vec2(row,sd+1.)));x=run<e.z*.5?floor(x/w)*w+.001:mix(.2,.8,run/e.z);}
vec2 t=e.w>.5?vec2(u.y,x):vec2(x,u.y);t=mix(c.xy,c.zw,t);t=abs(fract(t*.5+.5)*2.-1.);vec2 f=uFit[int(b.y+.5)];
float z=max(abs(c.z-c.x)/sz.x*f.x,abs(c.w-c.y)/sz.y*f.y)*uPx*float(textureSize(uPics,0).x);vec4 g=textureLod(uPics,vec3(t*f,b.y),max(0.,log2(z)));
if(d.x<-1.5)return vec4(mix(uInk[int(-d.x-1.5)],uInk[int(d.y+.5)],g.a<.5?0.:clamp((lum(g.rgb)-.44)*2.8+.5,0.,1.)),1);
return vec4(g.a<.5?uInk[0]:clamp((g.rgb-.5)*1.15+.5,0.,1.),1);}
/* the picture at one place in a window of n dots */
float tone(vec2 p,vec2 n,float more){vec2 f=uFit[int(b.y+.5)],t=mix(c.xy,c.zw,p/n);if(t.x<0.||t.y<0.||t.x>1.||t.y>1.)return -1.;float z=max(abs(c.z-c.x)/n.x*f.x,abs(c.w-c.y)/n.y*f.y)*float(textureSize(uPics,0).x);vec4 s=textureLod(uPics,vec3(t*f,b.y),max(0.,log2(z*more)));return s.a<.5?-1.:lum(s.rgb);}
/* d.z: how big a dot is; e: which pattern, how far along, its seed, its scale */
float bits(){vec2 n=floor(sz/d.z),p=floor(q*sz/d.z),g=p-floor(n*.5);int k=int(e.x+.5);float ph=e.y,sd=e.z,tn=e.w;
if(k==0){float t=.5+.13*sign(h(floor(p/vec2(37,53))+sd)-.5);return step(t,textureLod(uDots,(p*tn+vec2(ph,sd*37.))/256.,0.).r);}
if(k==1)return step(0.,sin((g.x*g.x*.013+g.x*g.y*.009+g.y*g.y*.005)*tn+ph));
if(k==2)return step(.5,h(floor(vec2(p.x+ph+floor(p.y*.4)*floor(tn),p.y)/vec2(floor(1.+tn*2.),1))+sd));
if(k==3){vec2 c=floor(p/vec2(4,6)),i=mod(p,vec2(4,6));c.y+=floor(ph);float col=floor(c.x/9.),len=2.+7.*h(vec2(col+sd,c.y));return i.x<3.&&i.y<5.&&mod(c.x,9.)<len?step(.42,h(c*8.+i+sd)):0.;}
if(k==4){float a=mod(floor(p.x/3.)+floor(p.y/3.),2.),o=length(g);a*=step(1.,mod(p.x,6.)+mod(p.y,6.));if(o<ph)a=abs(step(0.,sin(o*o*.021*tn))-a);return a;}
if(k==5){float w=mod(p.x,18.);return w<13.?step(.5,h(vec2(p.x+sd,floor((p.y+ph)/(4.+9.*h(vec2(p.x,sd))))))):0.;}
if(k==7){vec2 w=floor(p/tn);float a=0.;for(int i=0;i<9;i++){vec2 v=w+vec2(i%3-1,i/3-1),m=(v+.5+(vec2(h(v+sd),h(v+sd+40.))-.5)*.7)*tn;if(length(p+.5-m)<tn*.56&&tone(m,n,tn*.7)>(h(v+sd+80.)<.45?0.:.36))a=1.;}return a;}
vec2 f=uFit[int(b.y+.5)],t=mix(c.xy,c.zw,(p+.5)/n);if(t.x<0.||t.y<0.||t.x>1.||t.y>1.)return 0.;float z=max(abs(c.z-c.x)/n.x*f.x,abs(c.w-c.y)/n.y*f.y)*float(textureSize(uPics,0).x);vec4 s=textureLod(uPics,vec3(t*f,b.y),max(0.,log2(z)));
return s.a<.5?0.:step(texelFetch(uDots,ivec2(p)&255,0).a,clamp((lum(s.rgb)-.46)*1.7+.5,.04,.96));}
/* c: how many columns, the seed, the moment, how high it stands; d.z: how fine the threads; d.w: how much of the picture's own color; e.x: whose outline */
vec4 threads(){float cols=c.x,sd=c.y;vec2 s=sz/sz.x*cols,P=q*s;float col=floor(P.x),y=P.y*.55,id=floor(y),t=fract(y),H=1.;
for(int i=0;i<4;i++){if(h(vec2(col*7.+float(i)*31.,id+sd))<.36)break;t*=2.;H*=.5;id=id*2.+step(1.,t)+53.;t=fract(t);}
vec2 k=vec2(col*3.+sd,id);float own=h(k+5.),tick=floor(c.z*(.4+own)+own*9.),pick=h(k+vec2(11.,tick)),y0=q.y-t*H/(.55*s.y),lift=1.08-c.w*1.2+(h(vec2(col,sd+3.))-.5)*.22;
vec2 f2=uFit[int(e.x+.5)],g=vec2((q.x-.5)*.62+.5+(h(k+2.)-.5)*.05,min((mix(q.y,y0,step(.62,own))-lift)*sz.y/sz.x*.6,.5));
if(g.x<0.||g.x>1.||g.y<0.||textureLod(uPics,vec3(g*f2,e.x),1.).a<.5)return vec4(uInk[0]*.35,1);
float thin=step(.8,own)*step(.012,t*H);vec2 f=uFit[int(b.y+.5)];vec3 v,w;float wob=(q.x+sin(q.y*9.+pick*40.)*.0018*step(.5,own));
for(int i=0;i<3;i++){float x=floor(wob*d.z+float(i)*1.7*pick)/d.z,n=h(vec2(x*d.z,id*3.+float(i)*19.+sd));vec4 z=textureLod(uPics,vec3(vec2(abs(fract((x*.8+pick*.5+(h(vec2(id,float(i))+sd)-.5)*.16)*.5+.5)*2.-1.),clamp(y0+pick*.3,.02,.98))*f,b.y),1.);v[i]=mix(.25,z[i],z.a)*(.25+2.1*n*n);w[i]=z[i]*z.a;}
vec3 ink=uInk[1+int(h(k+vec2(3.,floor(c.z*.12)))*2.99)];ink/=max(.3,max(ink.r,max(ink.g,ink.b)));v*=mix(ink*1.35+.18,vec3(1),d.w);
float lit=pick<.3?.1:pick<.62?.38:1.15;if(pick>.978)v=ink*(.75+.25*h(vec2(floor(q.x*cols*3.),id)));v*=lit;if(thin>.5)v*=.09;
v+=step(t*H,.006)*step(.45,own)*w*.6;return vec4(clamp(v,0.,1.),1);}
/* d.x: what is wrong with it, d.y: which ink it leans to, d.z: contrast, d.w: its own color; e: the moment, its seed, how much, how solid the pane is */
vec4 pane(){int k=int(d.x+.5);float sd=e.y,am=e.z,tick=floor(e.x*9.);vec2 u=q;vec2 n=sz*620.;vec3 split=vec3(0);float dim=1.;
if(k==0){dim=.55+.45*step(.5,fract(u.y*sz.y*70.+e.x*2.));u.x+=(h(vec2(floor(u.y*sz.y*24.),tick+sd))-.5)*.12*am*step(.8,h(vec2(floor(u.y*sz.y*24.),tick+sd+9.)));}
if(k==1){float b=floor(u.y*sz.y*13.+sd);u.x+=(h(vec2(b,tick))-.5)*.5*am*step(.62,h(vec2(b,tick+4.)));split=vec3(-1,0,1)*(.012+.05*am);}
if(k==2){u.x+=sin(u.y*sz.y*26.+e.x*4.+sd)*.045*am+sin(u.y*sz.y*61.-e.x*3.)*.02*am;u.y+=sin(u.x*sz.x*19.+e.x*2.+sd)*.03*am;}
if(k==3){float e0=.25+.45*h(vec2(floor(u.x*sz.x*150.),sd));u.y=u.y>e0?mix(u.y,e0,min(1.,.65+am*.35)):u.y;}
if(k==4){float o=mod(floor(u.y*sz.y*110.),2.);u.x+=(o-.5)*.09*am;dim=.6+.4*o;}
if(k==5){vec2 g=floor(u*sz*vec2(9.,15.)+sd);float o=h(g+floor(e.x*2.));u+=(vec2(h(g+3.),h(g+7.))-.5)*.35*am*step(.5,o);}
vec2 f=uFit[int(b.y+.5)],w=c.zw-c.xy;float z=max(0.,log2(max(abs(w.x)*f.x/n.x,abs(w.y)*f.y/n.y)*float(textureSize(uPics,0).x)));
#define PIC(p) textureLod(uPics,vec3(clamp(mix(c.xy,c.zw,p),.002,.998)*f,b.y),z)
vec4 s=PIC(u);vec2 at=mix(c.xy,c.zw,u);float in1=step(0.,at.x)*step(at.x,1.)*step(0.,at.y)*step(at.y,1.);if(split.z>0.)s=vec4(PIC(u+vec2(split.x,0)).r,s.g,PIC(u+vec2(split.z,0)).b,max(s.a,max(PIC(u+vec2(split.x,0)).a,PIC(u+vec2(split.z,0)).a)));
s*=in1;s.rgb*=s.a;float l=clamp((lum(s.rgb)-.4)*d.z+.4,0.,1.);vec3 ink=mix(vec3(1),uInk[int(d.y+.5)],.35),r=mix(ink*l,clamp((s.rgb-.45)*d.z+.45,0.,1.),d.w);
if(k==6){vec2 o=2.2/n;float gx=lum(PIC(u+vec2(o.x,0)).rgb*PIC(u+vec2(o.x,0)).a)-lum(PIC(u-vec2(o.x,0)).rgb*PIC(u-vec2(o.x,0)).a),gy=lum(PIC(u+vec2(0,o.y)).rgb*PIC(u+vec2(0,o.y)).a)-lum(PIC(u-vec2(0,o.y)).rgb*PIC(u-vec2(0,o.y)).a);float j=smoothstep(.1,.42,length(vec2(gx,gy))*1.5);return vec4(ink*j*in1,j*.5*in1)*b.z;}
if(k==7){float c0=lum(PIC(u).rgb*PIC(u).a),c1=lum(PIC(u+vec2(0,c0*.05)).rgb*PIC(u+vec2(0,c0*.05)).a);vec2 g=vec2(u.x+c1*.035,u.y+c1*(.04+.06*am))*sz*52.;vec2 j=abs(fract(g)-.5)/fwidth(g);float w1=1.-smoothstep(.35,1.3,min(j.x,j.y)),on=in1*step(.05,max(c1,s.a*.4));return vec4(ink*w1*(.25+c1)*on,w1*.4*on)*b.z;}
float a=max(s.a,e.w);return vec4(r*dim+uInk[0]*(1.-s.a)*e.w,a)*b.z;}
void main(){int m=int(b.w+.5);vec2 p=q;vec3 lo=uInk[int(d.x+.5)],hi=uInk[int(d.y+.5)];
if(lod>=0.&&e.w==0.){vec4 s=textureLod(uPics,vec3(q*uFit[int(b.y+.5)],b.y),lod);if(uSolid>0.?s.a<.999:s.a<.002)discard;o=vec4(mix(mix(lo,hi,clamp((lum(s.rgb)-.46)*d.z+.5,0.,1.)),s.rgb,d.w),1)*s.a*b.z;return;}
if(m==1){o=vec4(lo,1)*b.z;return;}
if(m==7){o=vec4(printed(mix(c.xy,c.zw,q)),1)*b.z;return;}
if(m==10){o=threads();return;}
if(m==11){o=pane();return;}
if(m==9){vec4 z=torn();if(z.a<.5)discard;o=z*b.z;return;}
if(m==8){o=vec4(mix(lo,hi,bits()),1)*b.z;return;}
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


/* ---------- grains ---------- */
/* Four ways to break a tone into marks, 256 by 256 and endless: worms, flowing lines, lines the other way, fine dots. Every value turns up equally often, so a tone of 30% inks 30%. */
const grains = () => {
  const S = 256, A = S * S, r = dice(11), out = new Uint8Array(A * 4), noise = () => Float32Array.from({ length: A }, () => r() - .5);
  const blur = (v, sd) => { const R = Math.ceil(sd * 2.6), k = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * sd * sd))), sum = k.reduce((a, b) => a + b, 0), t = new Float32Array(A), o = new Float32Array(A); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let a = 0; for (let j = -R; j <= R; j++) a += v[y * S + ((x + j) & 255)] * k[j + R]; t[y * S + x] = a / sum; } for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let a = 0; for (let j = -R; j <= R; j++) a += t[((y + j) & 255) * S + x] * k[j + R]; o[y * S + x] = a / sum; } return o; };
  const worms = (sd, times) => { let v = noise(); for (let i = 0; i < times; i++) { const a = blur(v, sd), b = blur(v, sd * 1.7); for (let j = 0; j < A; j++) v[j] = Math.tanh((a[j] - b[j]) * (i ? 9 : 40)); } return blur(v, .8); };
  const lines = (kx, ky) => { const n = blur(noise(), 20), top = n.reduce((a, b) => Math.max(a, Math.abs(b)), 0), v = new Float32Array(A), d = blur(noise(), 1.4), hi = d.reduce((a, b) => Math.max(a, Math.abs(b)), 0); for (let i = 0; i < A; i++) v[i] = Math.sin((TAU * (kx * (i & 255) + ky * (i >> 8))) / S + (n[i] / top) * 15) + (d[i] / hi) * .7; return v; };
  [worms(1.7, 7), lines(12, 31), lines(30, -15), worms(.85, 2)].forEach((v, c) => { const at = Float32Array.from(v).sort(); for (let i = 0; i < A; i++) { let a = 0, b = A; while (a < b) { const m = (a + b) >> 1; if (at[m] < v[i]) a = m + 1; else b = m; } out[i * 4 + c] = (a / A) * 255; } });
  return out;
};
/* a rectangle cut into seven: rows of two, three and two */
const seven = (r, x0, y0, x1, y1) => { const a = r.in(.2, .42), b = r.in(.58, .8), c = r.in(.3, .7), d = r.in(.18, .34), e = r.in(.66, .82), f = r.in(.3, .7); return [[0, c, 0, a], [c, 1, 0, a], [0, d, a, b], [d, e, a, b], [e, 1, a, b], [0, f, b, 1], [f, 1, b, 1]].map(([l, m, t, u]) => [mix(x0, x1, l), mix(y0, y1, t), mix(x0, x1, m), mix(y0, y1, u)]); };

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
  print: { name: 'Print', about: 'A picture printed in four inks, cut into panes that slide, stretch and close in on the grain', sounds: ['acid', 'reel'], palette: 'Process',
    start(a, r) { const st = { r, at: -9, seen: 0, n: 0, to: null, turn: r.int(6) }; this.sheet(a, st); this.next(a, st); st.from = st.to; return st; },
    /* the sheet: the picture as large as it goes, on paper with a strip of each ink round it */
    sheet(a, st) { st.pic = a.cut(st.r); a.title(st.pic); const PW = Math.min(a.W * 1.62, a.H * 1.62 * .72), PH = PW / .72, ar = a.ar(st.pic); let h = (PW * 1.12) / ar; h = clamp(h, PH * .72, PH * 1.12); st.PW = PW; st.PH = PH; st.fit = [(h * ar) / PW, h / PH]; },
    next(a, st) { const r = st.r, W = a.W, H = a.H, { PW, PH } = st, order = ['whole', 'bands', 'full', 'inks', 'close', 'apart']; st.kind = order[(st.turn + st.n) % 6]; if (st.n && st.kind === 'whole') this.sheet(a, st); st.n++; st.from = st.to; st.at = a.time; const k = st.kind, x0 = -st.PW / 2, y0 = -st.PH / 2;
      /* the part of the sheet a pane shows, never pulled out of shape */
      const spot = () => a.spot(st.pic, r).map((v, i) => .5 + (v - .5) * st.fit[i]), look = (b, z) => { const [x, y] = spot(); const w = ((b[2] - b[0]) / PW) * z / 2, h = ((b[3] - b[1]) / PH) * z / 2; return [x - w, y - h, x + w, y + h]; }, own = (b, z = 1, x = 0, y = 0) => [(b[0] - x - x0) / PW, (b[1] - y - y0) / PH, (b[2] - x - x0) / PW, (b[3] - y - y0) / PH].map((v, i) => .5 + (v - .5) * z), all = seven(r, -W, -H, W, H), page = seven(r, x0, y0, x0 + PW, y0 + PH);
      const pane = (at, c, inks = 15, solid = 0) => ({ at, c, inks, solid }); st.ground = k === 'apart' ? 4 : 0;
      if (k === 'whole') st.to = page.map(b => pane(b, own(b)));
      if (k === 'bands') { const g = [r.in(.55, .8), r.in(1.05, 1.24), r.in(.6, .95)], up = [r.in(.05, .2), 0, r.in(.05, .2)]; st.to = page.map((b, i) => { const n = i < 2 ? 0 : i < 5 ? 1 : 2, at = [b[0] * g[n], b[1] + (n - 1) * up[n] * H, b[2] * g[n], b[3] + (n - 1) * up[n] * H]; return pane(at, i % 3 === 1 ? look(at, r.in(.16, .3)) : own(b)); }); }
      if (k === 'full') st.to = all.map((b, i) => pane(b, look(b, [.2, .7, .4, .85, .14, .55, .3][(i + st.n) % 7])));
      if (k === 'inks') { const z = Math.max(.8, PW / W / 2.1), m = [1, 2, 4, 9, 3, 6, 5]; st.to = all.map((b, i) => pane(b, own(b, z), m[(i * 3 + st.n) % 7], (i + st.n) % 7 === 0 ? 1 + r.int(3) : 0)); }
      if (k === 'close') { const [x, y] = spot(), z = r.pick([.12, .17, .24]); st.to = all.map(b => pane(b, own(b, z).map((v, i) => v + (i & 1 ? y : x) - .5))); }
      if (k === 'apart') st.to = all.map((b, i) => { const w = (b[2] - b[0]) * r.in(.2, .4), h = (b[3] - b[1]) * r.in(.22, .4), x = (b[0] + b[2]) / 2 + r.in(-.06, .06), y = (b[1] + b[3]) / 2 + r.in(-.08, .08), at = [x - w, y - h, x + w, y + h]; return pane(at, i % 3 === 1 ? own(at) : look(at, r.in(.25, .7))); }); },
    draw(a, st) { const e = a.ear, long = a.time - st.at; if ((e.count !== st.seen && long > 1.5 / a.speed && e.power > .25) || long > 2.6 / a.speed) this.next(a, st); st.seen = e.count; const t = a.time - st.at, beat = 1 - .05 * e.hit * a.react, drift = t * .012 * a.speed;
      const dark = a.light ? st.ground : 0; a.put({ x: 0, y: 0, w: a.W * 2, h: a.H * 2, mode: 1, lo: dark ? 4 : 0 });
      st.to.forEach((p, i) => { const o = st.from[i], g = ease(t / .55 - i * .07), at = p.at.map((v, j) => mix(o.at[j], v, g)), c = p.c.map((v, j) => mix(o.c[j], v, g)), mx = (c[0] + c[2]) / 2, my = (c[1] + c[3]) / 2, still = st.kind === 'whole' ? 1 : beat * (1 - drift), see = [mx + (c[0] - mx) * still, my + (c[1] - my) * still, mx + (c[2] - mx) * still, my + (c[3] - my) * still], who = g < .5 ? o : p, w = at[2] - at[0], h = at[3] - at[1], x = at[0] + w / 2, y = at[1] + h / 2;
        a.put({ x, y, w, h, pic: st.pic, mode: 7, crop: see, con: 1.35, nat: who.inks, fu: st.fit[0], fv: st.fit[1], push: .72, edge: 5.5 * 4 ** (.5 - a.grain) });
        /* a flat ink comes down like a shutter and goes up again */
        if (p.solid) { const down = ease(t / .3) - ease((t - .75) / .4); if (down > 0) a.put({ x, y: at[1] + (h * down) / 2, w, h: h * down, mode: 1, lo: p.solid }); } }); } },
  fault: { name: 'Fault', about: 'Pictures laid out like a map and broken along fault lines: rows slip, smear and slide past', sounds: ['ticks', 'tide'], palette: 'Atlas',
    start(a, r) { const st = { r, at: -9, seen: 0, n: 0, tick: 0 }; this.next(a, st); return st; },
    next(a, st) { const r = st.r, W = a.W, H = a.H, dot = (st.dot = (W * 2) / Math.round(150 * 4 ** (.5 - a.grain))), snap = v => Math.round(v / dot) * dot; st.at = a.time; st.pic = r() < .5 ? a.cut(r) : r.pick(a.wholes); st.two = r.pick(a.wholes); st.pat = a.pat(r); a.title(st.pic); st.n++; const B = (st.B = []), add = (x0, y0, x1, y1, m = {}) => B.push({ x0: snap(x0), y0: snap(y0), x1: snap(x1), y1: snap(y1), seed: r.int(900), slip: r.in(.05, .4), smear: r.pick([0, .1, .3, .6]), up: r() < .3 ? 1 : 0, zoom: r.pick([.3, .5, .9]), at: [r.in(.3, .7), r.in(.3, .7)], ink: -1, row: r.pick([1, 1, 2, 3]), pic: r.pick([st.pic, st.pic, st.two, st.pat]), ...m });
      /* land: a few big sheets; then plates of flat ink on their edges; then small broken pieces along the joins */
      const cut = r.in(-.25, .15) * H, side = r.in(-.35, .35) * W; add(-W * 1.15, -H * 1.05, side + W * .2, cut, { pic: st.pic, zoom: 1, slip: .12, smear: .12 }); add(side, -H * 1.05, W * 1.15, cut + H * .12, { pic: st.two, slip: .14, smear: .15 }); add(-W * 1.15, cut, side - W * .1, H * 1.05, { pic: st.pat, slip: .2, smear: .5, up: 1 }); add(side - W * .2, cut + H * .08, W * 1.15, H * 1.05, { pic: st.pic, zoom: .5, slip: .12, smear: .1 });
      for (let i = Math.round(5 + 5 * a.dense); i--; ) { const w = r.in(.25, 1) * W, h = r.in(.06, .26) * H, x = r.pick([-W * .9, side - w * .3, W - w * .8, r.in(-W, W * .6)]), y = r.pick([cut - h * .5, r.in(-H, H * .8), r.in(-H, H * .8)]); add(x, y, x + w, y + h, { ink: r.pick([1, 2, 0, 0, 3, 4]), slip: r.in(.15, .7), row: r.pick([1, 2, 4]) }); }
      for (let i = Math.round(5 + 9 * a.dense); i--; ) { const w = r.in(.12, .7) * W, h = r.in(.03, .16) * H, x = r() < .6 ? side + r.in(-.5, .3) * W : r.in(-W, W * .8), y = r() < .5 ? cut + r.in(-.15, .2) * H : r.in(-H, H * .9); add(x, y, x + w, y + h, { slip: r.in(.3, .9), smear: r.pick([.2, .6, .9]) }); }
      /* two columns that never stop, a table of marks, and the strips that slide past */
      const cx = r.sign() * W * .72; st.fall = [0, 1].map(i => ({ x0: snap(cx + (i - 1) * W * .22), x1: snap(cx + i * W * .22), pic: i ? st.two : st.pic, v: (i ? -1 : 1) * r.in(.3, .7), seed: r.int(900) })); st.codes = [0, 1, 2].map(() => ({ x: r.in(-.7, .7) * W, y: r.in(-.8, .7) * H, w: r.in(.3, .7) * W, h: r.in(.05, .14) * H, seed: r.int(90), flip: r() < .5 })); st.trains = [{ y: snap(cut), h: H * .045, v: r.sign() * r.in(.35, .7), pic: st.two }, { y: snap(cut + r.in(.2, .5) * H), h: H * .022, v: r.sign() * r.in(.5, 1), pic: st.pic }]; },
    draw(a, st) { const e = a.ear, W = a.W, H = a.H, long = a.time - st.at; if ((e.count !== st.seen && long > 3.2 / a.speed && e.power > .3) || long > 5 / a.speed) { this.next(a, st); a.knock = .7; } if (e.count !== st.seen) st.tick += .5 + e.power; st.seen = e.count; const t = a.time - st.at, tick = st.tick + a.time * 1.6 * a.speed, slip = .55 + .9 * e.hit * a.react, dot = st.dot;
      const torn = (p, x0, y0, x1, y1, crop, more = {}) => a.put({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, mode: 9, pic: p.pic, crop, lo: p.ink ?? -1, con: dot * (p.row || 1), nat: clamp((p.slip ?? .2) * slip), fu: tick, fv: p.seed, push: p.smear ?? 0, edge: p.up ?? 0, ...more });
      a.put({ x: 0, y: 0, w: W * 2, h: H * 2, mode: 1, lo: 0 });
      st.B.forEach((p, i) => { const w = p.x1 - p.x0, h = p.y1 - p.y0, ar = a.ar(p.pic), cw = p.zoom / 2, ch = ((cw * h) / w) * ar, g = ease((t - i * .018) / .22), o = i < 4 ? 0 : Math.round(((1 - g) * (i & 1 ? 1 : -1) * W * .8) / dot) * dot, d = Math.round((Math.sin(a.time * .5 + p.seed) * dot * 3 * a.speed) / dot) * dot; torn(p, p.x0 + o + d, p.y0, p.x1 + o + d, p.y1, [p.at[0] - cw, p.at[1] - ch, p.at[0] + cw, p.at[1] + ch]); });
      for (const c of st.codes) a.put({ x: c.x, y: c.y, w: c.w, h: c.h, mode: 8, lo: c.flip ? 0 : 4, hi: c.flip ? 4 : 0, con: dot * .5, fu: 3, fv: Math.floor(a.time * 7 * a.speed) + 100, push: c.seed, edge: 1 });
      for (const f of st.fall) { const w = f.x1 - f.x0, ch = (.25 * H * 2 * a.ar(f.pic)) / w, y = Math.floor((a.time * f.v * a.speed * ch * .3) / .02) * .02; torn({ ...f, slip: .5, smear: .55, up: 1, row: 2 }, f.x0, -H * 1.1, f.x1, H * 1.1, [.35, y, .6, y + ch]); }
      for (const s of st.trains) { const cw = ((.16 * W * 2) / s.h) / a.ar(s.pic), x = a.time * s.v * a.speed * (1 + .6 * e.low * a.react); a.put({ x: 0, y: s.y, w: W * 2, h: s.h + dot * 2, mode: 1, lo: 4 }); torn({ pic: s.pic, slip: 0, seed: 1 }, -W, s.y - s.h / 2, W, s.y + s.h / 2, [x, .42, x + cw, .58]); }
      a.put({ x: -W * .55, y: 0, w: a.W * .006, h: H * 2, mode: 1, lo: 1 }); a.put({ x: W * .3, y: 0, w: a.W * .003, h: H * 2, mode: 1, lo: 4 }); } },
  negative: { name: 'Negative', about: 'Stark black and white pictures with pieces turned to negative, slipped rows, solid bars and big dots', sounds: ['motor', 'rumble'], palette: 'Film',
    start(a, r) { const st = { r, at: -9, seen: 0, n: r.int(6), dark: r() < .5, bars: [], slip: 0, roll: 0 }; this.next(a, st); return st; },
    next(a, st) { const r = st.r, order = ['plain', 'dots', 'plain', 'small', 'close', 'coarse']; st.kind = order[st.n++ % 6]; st.at = a.time; st.dark = !st.dark; st.pic = r() < .7 || !a.wholes.length ? a.cut(r) : r.pick(a.wholes); st.two = a.cut(r); a.title(st.pic); st.cx = .5 + r.in(-.06, .06); st.cy = .5 + r.in(-.06, .06); st.way = r.sign(); st.big = r.in(1, 1.25); st.side = r.sign(); st.seed = r.int(900); if (st.kind === 'close') { st.cx = r.in(.35, .65); st.cy = r.in(.35, .65); st.big = r.in(2.2, 3.6); } st.bars = []; for (let i = Math.round(2 + 4 * a.dense); i--; ) st.bars.push(this.bar(a, st)); },
    /* a bar is a piece of the picture turned round, knocked sideways, or painted over; only one or two change at once, so the whole picture never flickers */
    bar(a, st) { const r = st.r, tall = r() < .16; return { at: a.time, kind: r.pick(['turn', 'turn', 'turn', 'shift', 'shift', 'ink', 'ink', 'line']), x: r() < .5 ? 0 : r.in(-.7, .7) * a.W, y: r.in(-.95, .95) * a.H, w: tall ? r.in(.12, .4) * a.W : r.pick([2, 2, 1.1, .8]) * a.W, h: tall ? r.in(.4, .8) * a.H : r.in(.03, .2) * a.H, off: r.in(-.3, .3), ink: r() < .5 ? 0 : 4, seed: r.int(900) }; },
    draw(a, st) { const e = a.ear, r = st.r, W = a.W, H = a.H, long = a.time - st.at; if ((e.count !== st.seen && long > 1.5 / a.speed && e.power > .3) || long > 2.8 / a.speed) { this.next(a, st); a.knock = .8; } else if (e.count !== st.seen && st.bars.length && a.time - (st.swap ?? -9) > .34) { st.swap = a.time; st.bars[r.int(st.bars.length)] = this.bar(a, st); if (r() < .35) st.slip = 1; if (r() < .08) st.roll = 1; } st.seen = e.count; const dt = a.time - (st.last ?? a.time); st.last = a.time; st.slip *= Math.exp(-dt * 7); st.roll *= Math.exp(-dt * 5);
      const t = a.time - st.at, lo = st.dark ? 0 : 4, hi = 4 - lo, small = st.kind === 'small', ar = a.ar(st.pic), dot = (W * 2) / Math.round(220 * 4 ** (.5 - a.grain)), tick = Math.floor(a.time * 11), tall = (small ? .52 : 1) * st.big * (1 + .035 * t * st.way + .05 * e.hit * a.react) * Math.max(H * 1.5 < (W * 1.7) / ar ? H * 1.5 : (W * 1.7) / ar, st.kind === 'close' ? H * 2 : 0), wide = tall * ar, oy = small ? -H * .12 : 0;
      a.put({ x: 0, y: 0, w: W * 2, h: H * 2, mode: 1, lo });
      const part = (x, y, w, h, turned, off = 0, slip = 0) => { const X0 = Math.max(-W, x - w / 2), X1 = Math.min(W, x + w / 2), Y0 = Math.max(-H, y - h / 2), Y1 = Math.min(H, y + h / 2); if (X1 <= X0 || Y1 <= Y0) return; const l = turned ? hi : lo, k = turned ? lo : hi, u = v => st.cx + v / wide + off, v = y => st.cy + (y - oy) / tall + st.roll * .7, box = { x: (X0 + X1) / 2, y: (Y0 + Y1) / 2, w: X1 - X0, h: Y1 - Y0, pic: st.pic, crop: [u(X0), v(Y0), u(X1), v(Y1)] };
        if (st.kind === 'dots') a.put({ ...box, mode: 8, lo: l, hi: k, con: dot * .5, fu: 7, fv: 0, push: st.seed + Math.floor(a.time * 2.5 * a.speed), edge: Math.round(15 * (1 + .25 * e.low * a.react)) }); else if (st.kind === 'coarse') a.put({ ...box, mode: 8, lo: l, hi: k, con: dot * (2.2 + 1.5 * ease(1 - t / .5)), fu: 6 }); else a.put({ ...box, mode: 9, lo: -2 - l, hi: k, con: dot * 2, nat: slip, fu: tick, fv: st.seed, push: slip * .5 }); };
      if (small) { const w = W * 1.5, h = Math.min(H * 1.1, w * 1.05); a.put({ x: 0, y: oy, w, h, mode: 1, lo: hi }); part(0, oy, w, h, true, 0, st.slip * .3); } else part(0, 0, W * 2, H * 2, false, 0, st.slip * .3);
      for (const b of st.bars) { const age = a.time - b.at, g = ease(age / .09), y = b.y + Math.sin(b.seed + a.time * .8 * a.speed) * H * .05, w = b.w * g; if (b.kind === 'ink') a.put({ x: b.x, y, w, h: b.h * .7, mode: 1, lo: b.ink }); else if (b.kind === 'line') for (let i = 0; i < 5; i++) a.put({ x: b.x + Math.sin(b.seed + i * 2.3 + tick) * W * .3, y: y + (i - 2) * b.h * .22, w: w * (.3 + .6 * fract(b.seed * .37 + i * .61)), h: dot * 1.4, mode: 1, lo: i & 1 ? hi : lo }); else part(b.x, y, w, b.h, b.kind === 'turn', b.kind === 'shift' ? b.off : 0, .06 + st.slip * .4); }
      if (small) { const n = 4; for (let i = 0; i < n; i++) { const lit = (a.ear.count + i) % n === 0, s = (W * 1.5) / n; a.put({ x: -W * .75 + s * (i + .5), y: H * .62, w: s * .9, h: s * .9, mode: 1, lo: lit ? hi : lo }); a.put({ x: -W * .75 + s * (i + .5), y: H * .62, fit: s * .82, pic: i & 1 ? st.pic : st.two, lo: lit ? hi : lo, hi: lit ? lo : hi, con: 2.6 }); } } } },
  bits: { name: 'Bits', about: 'Square dots, on or off: worms, ripples, columns of code and the picture itself, in panes that keep dividing', sounds: ['chip', 'static'], palette: 'Film',
    start(a, r) { const st = { r, at: -9, seen: 0, n: r.int(5) }; this.next(a, st); return st; },
    pane(a, st, x0, y0, x1, y1, fine) { const r = st.r, kind = r.pick([0, 0, 1, 2, 3, 3, 4, 5, 6, 6]), pic = kind === 6 ? (r() < .7 ? st.pic : a.cut(r)) : 0; return { x0, y0, x1, y1, kind, pic, cell: st.dot * (fine ? 1 : r.pick([1, 1, 2, 3])), seed: r.int(90), scale: kind === 1 ? r.pick([.6, 1.4, 3, 6, 11]) : kind === 0 ? r.pick([.5, 1, 1]) : r.pick([1, 2, 3]), flip: r() < .22, way: r.sign(), zoom: r.in(.55, 1.15) }; },
    next(a, st) { const r = st.r, W = a.W, H = a.H; st.at = a.time; st.pic = a.cut(r); a.title(st.pic); a.card(st.pic); st.dot = (W * 2) / Math.round(180 * 4 ** (.5 - a.grain)); const kind = ['panes', 'grid', 'panes', 'finer', 'columns'][st.n++ % 5], P = []; st.kind = kind; const add = (...b) => { P.push(this.pane(a, st, ...b)); return P.at(-1); };
      if (kind === 'panes') { const cut = (x0, y0, x1, y1, deep) => { const w = x1 - x0, h = y1 - y0; if (!deep || (P.length > 1 && r() < .2)) return add(x0, y0, x1, y1); const k = r.pick([.34, .5, .66]); if (w * r.in(.8, 1.25) > h) { cut(x0, y0, x0 + w * k, y1, deep - 1); cut(x0 + w * k, y0, x1, y1, deep - 1); } else { cut(x0, y0, x1, y0 + h * k, deep - 1); cut(x0, y0 + h * k, x1, y1, deep - 1); } }; cut(-W, -H, W, H, 3); let big = P[0]; for (const p of P) if ((p.x1 - p.x0) * (p.y1 - p.y0) > (big.x1 - big.x0) * (big.y1 - big.y0)) big = p; big.kind = 6; big.pic = st.pic; big.cell = st.dot; big.flip = false; big.zoom = 1; }
      if (kind === 'grid' || kind === 'finer') { const n = kind === 'grid' ? 3 : 5, m = Math.max(2, Math.round((n * H) / W / 1.15)); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) add(-W + (W * 2 * i) / n, -H + (H * 2 * j) / m, -W + (W * 2 * (i + 1)) / n, -H + (H * 2 * (j + 1)) / m, true); }
      if (kind === 'columns') for (let i = 0; i < 4; i++) { const p = add(-W + (W * i) / 2, -H, -W + (W * (i + 1)) / 2, H); p.kind = i === st.n % 4 ? 6 : 3; p.pic = st.pic; p.under = 5; p.scale = 1; p.cell = st.dot; p.flip = false; }
      st.P = P; },
    draw(a, st) { const e = a.ear, long = a.time - st.at; if ((e.count !== st.seen && long > 1.7 / a.speed && e.power > .25) || long > 3 / a.speed) this.next(a, st); st.seen = e.count; const t = a.time - st.at, step = Math.floor(a.time * 12 * a.speed) / 12, edge = st.dot * 1.2;
      a.put({ x: 0, y: 0, w: a.W * 2, h: a.H * 2, mode: 1, lo: 0 });
      const show = (p, kind, x0, y0, x1, y1) => { const w = x1 - x0 - edge, h = y1 - y0 - edge; if (w <= 0 || h <= 0) return; const ar = a.ar(p.pic), full = Math.max(w / ar, h * .8) * p.zoom, cw = w / (full * ar) / 2, ch = h / full / 2, R = Math.hypot(w, h) / p.cell / 2, along = kind === 0 ? step * 9 * p.way : kind === 1 ? step * 2.4 * p.way + e.low * a.react * Math.min(1.2, p.scale * .12) : kind === 4 ? R * ease(((t * .5 + p.seed / 90) % 1) * 1.3) * .8 : kind === 3 ? step * 2.5 + 200 : kind === 5 ? step * 4 * p.way + 900 : Math.floor(step * 14) + 100;
        a.put({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w, h, mode: 8, pic: p.pic, crop: [.5 - cw, .5 - ch, .5 + cw, .5 + ch], lo: p.flip ? 4 : 0, hi: p.flip ? 0 : 4, con: p.cell, fu: kind, fv: along, push: p.seed, edge: p.scale }); };
      st.P.forEach((p, i) => { /* panes slide in along their rows, a few dots at a time */
        const late = Math.max(0, t - .02 * (i % 7)), off = (1 - ease(late / .3)) * p.way * a.W * .7, o = Math.round(off / st.dot) * st.dot, x0 = clamp(p.x0 + o, -a.W, a.W), x1 = clamp(p.x1 + o, -a.W, a.W);
        if (p.under === undefined) return show(p, p.kind, x0, p.y0, x1, p.y1);
        /* a bright bar runs down each column and leaves something else behind it */
        const y = Math.round(mix(p.y0, p.y1, clamp((t - i * .28) / 1.1)) / st.dot) * st.dot; show(p, p.kind, p.x0, p.y0, p.x1, y); show(p, p.under, p.x0, y, p.x1, p.y1); if (y > p.y0 && y < p.y1) a.put({ x: (p.x0 + p.x1) / 2, y, w: p.x1 - p.x0, h: st.dot * 5, mode: 1, lo: 4 }); });
      if (st.kind === 'grid') { const w = a.W * 1.3, h = w / 2, x = -a.W + w / 2, y = -a.H * .36; a.put({ x, y, w, h, mode: 1, lo: 4 }); a.put({ x, y, w, h, pic: a.CARD, mode: 2, lo: 0, crop: [0, 0, 1, 1] }); } } },
  threads: { name: 'Threads', about: 'Columns of cells, each one row of a picture pulled down into threads of color, that surge up and fall away', sounds: ['static', 'rumble'], palette: 'Signal',
    start(a, r) { const st = { r, at: -9, seen: 0, high: .2, tick: 0, quiet: true }; this.next(a, st); st.high = .7; return st; },
    next(a, st) { const r = st.r; st.at = a.time; st.pic = r() < .5 ? a.cut(r) : r.pick(a.wholes); st.top = r() < .4 ? r.pick(a.wholes) : a.cut(r); st.seed = r.int(700); st.cols = Math.max(3, Math.round(r.in(4, 6.4) * (a.W > a.H ? 1.9 : 1) * 1.7 ** (a.dense - .8))); st.stand = r.in(.85, 1.2); a.title(st.pic); },
    draw(a, st) { const e = a.ear, long = a.time - st.at, dt = Math.min(.1, a.time - (st.last ?? a.time)); st.last = a.time; if ((e.count !== st.seen && long > 2.4 / a.speed && e.power > .3) || long > 4.2 / a.speed) { this.next(a, st); a.knock = .5; } if (e.count !== st.seen) st.tick += .5 + e.power * a.react; st.seen = e.count; const t = a.time - st.at, goal = (t * a.speed < 1.5 ? st.stand : .16) + .3 * e.low * a.react; st.high += (goal - st.high) * (1 - Math.exp(-dt * (goal > st.high ? 5 : 2.2) * a.speed)); st.tick += dt * 2.2 * a.speed;
      /* it moves in steps, like a picture that can't keep up */
      if (a.time - (st.held ?? -9) > .07) { st.held = a.time; st.show = st.high; } a.put({ x: 0, y: 0, w: a.W * 2, h: a.H * 2, mode: 10, pic: st.pic, crop: [st.cols, st.seed, st.tick, st.show], con: Math.round(260 * 4 ** (a.grain - .5) * Math.max(1, a.W / .45)), nat: a.nat(.35), fu: st.top }); } },
  layers: { name: 'Layers', about: 'See-through panes of pictures laid over one another, each with its own fault: scans, waves, splits, outlines and wire', sounds: ['static', 'motor'], palette: 'Film',
    faults: ['SCAN', 'SPLIT', 'WAVE', 'SMEAR', 'LACE', 'SHARD', 'OUTLINE', 'WIRE'],
    start(a, r) { const st = { r, at: -9, seen: 0, n: r.int(5), quiet: true }; this.next(a, st); return st; },
    next(a, st) { const r = st.r, W = a.W, H = a.H, any = () => (r() < .5 ? a.cut(r) : r.pick(a.wholes)); st.at = a.time; st.n++; st.color = st.n % 5 === 0 && !a.light ? 1 + r.int(3) : 0; const main = any(), P = (st.P = []);
      const add = (pic, k, x, y, w, more = {}) => { const ar = a.ar(pic), h = Math.min(w / ar, H * 2.6); P.push({ pic, k, x, y, w: h * ar, h, rot: r.in(-.07, .07), ink: r.pick([4, 4, 4, 1, 2]), seed: r.int(90), am: r.in(.35, 1), nat: r() < .25 ? .85 : 0, con: 1.6, solid: 0, dx: r.in(-.03, .03), dy: r.in(-.03, .03), z: r.in(-.03, .06), ...more }); };
      const full = Math.max(W * 2.3, H * 2.3 * a.ar(main)); add(main, r.pick([6, 7, 2, 0, 6, 1, 3]), r.in(-.1, .1) * W, r.in(-.1, .1) * H, full * r.in(1, 1.35), { back: true, nat: st.color ? .9 : 0, con: 1.9 }); if (r() < .55) add(r() < .5 ? main : any(), r.pick([6, 7]), r.in(-.2, .2) * W, r.in(-.2, .2) * H, full * r.in(.7, 1), { back: true });
      for (let i = Math.round(3 + 3.4 * a.dense); i--; ) add(any(), r.int(8), r.in(-.62, .62) * W, r.in(-.68, .68) * H, r.in(.4, 1.05) * Math.min(W, H) * (i ? 1 : 1.35), { solid: r() < .55 ? r.in(.12, .4) : 0, tag: true, al: r.in(.7, .96) }); a.title(main);
      /* the small print is the museum's own */
      const tags = P.filter(p => p.tag).slice(0, 8), short = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s); tags.forEach((p, i) => (p.line = i)); a.letter(a.CARD, 1024, 1024, g => { g.font = '58px VT323,monospace'; tags.forEach((p, i) => { const q = a.pics[p.pic]; g.fillText(`${short((q.title || 'Yours').toUpperCase(), 24)}  ${this.faults[p.k]}`, 4, i * 128 + 50, 1010); g.globalAlpha = .6; g.fillText(short([q.no && 'No. ' + q.no, q.date].filter(Boolean).join('  '), 40).toUpperCase(), 4, i * 128 + 104, 1010); g.globalAlpha = 1; }); }); },
    draw(a, st) { const e = a.ear, W = a.W, H = a.H, long = a.time - st.at; if ((e.count !== st.seen && long > 1.25 / a.speed && e.power > .25) || long > 2.6 / a.speed) { this.next(a, st); a.knock = .6; } st.seen = e.count; const t = (a.time - st.at) * a.speed, line = Math.max(a.W * .0035, .0016), mark = a.light ? 4 : 4;
      a.put({ x: 0, y: 0, w: W * 2, h: H * 2, mode: 1, lo: st.color }); const see = [];
      for (const p of st.P) { const k = 1 + p.z * t * 2 + .03 * e.hit * a.react * (p.back ? .5 : 1), x = p.x + p.dx * t, y = p.y + p.dy * t, w = p.w * k, h = p.h * k; a.put({ x, y, w, h, rot: p.rot, pic: p.pic, mode: 11, alpha: p.al ?? .98, crop: [0, 0, 1, 1], lo: p.k, hi: p.ink, con: p.con, nat: a.nat(p.nat), fu: a.time % 97, fv: p.seed, push: p.am * (.45 + .9 * e.hit * a.react), edge: p.solid }); if (p.tag) see.push([p, x, y, w, h]); }
      /* corner marks and small print, only while they are being read */
      for (const [p, x, y, w, h] of see) { const s = .045, c = Math.cos(p.rot), n = Math.sin(p.rot), on = (u, v, a1, b1) => a.put({ x: x + u * c - v * n, y: y + u * n + v * c, w: a1, h: b1, rot: p.rot, mode: 1, lo: mark, alpha: .9 }); for (const [i, j] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) { on(i * (w / 2 - s / 2), j * h / 2, s, line); on(i * w / 2, j * (h / 2 - s / 2), line, s); } if (a.words && p.line !== undefined) { const tw = .56, th = tw / 8, u = Math.min(W - tw / 2 - .02, Math.max(-W + tw / 2 + .02, x - w / 2 + tw / 2)), v = Math.max(-H + th, y - h / 2 - th * .62); a.put({ x: u, y: v, w: tw, h: th, pic: a.CARD, mode: 2, lo: mark, crop: [0, p.line / 8, 1, (p.line + 1) / 8] }); } }
      const y = H * .955, far = W * .92; a.put({ x: 0, y, w: far * 2, h: line * .7, mode: 1, lo: mark, alpha: .4 }); const lv = clamp(e.level); a.put({ x: -far + far * lv, y, w: far * 2 * lv, h: line * 3, mode: 1, lo: mark }); } },
};

self.Archive = class Archive {
  constructor(canvas, { seed = 1, size = 900, keep = false } = {}) {
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: keep, powerPreference: 'high-performance' })); if (!gl) throw Error('no WebGL 2');
    this.canvas = canvas; this.LS = Math.min(size, gl.getParameter(gl.MAX_TEXTURE_SIZE)); this.time = 0; this.ear = new self.Ear(); this.react = 1; this.speed = 1; this.dense = 1; this.natural = .5; this.grain = .5; this.tape = .35; this.knock = 0; this.words = true; this.at = -.36; this.seed = seed; this.rnd = dice(seed); this.pics = []; this.CARD = N; this.BIG = N + 1; this.LINE = N + 2;
    const make = (a, b) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, a], [gl.FRAGMENT_SHADER, b]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--; ) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
    this.main = make(VS, FS); this.last = make(FLAT, LAST); this.none = gl.createVertexArray(); this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, MOST * FLOATS * 4, gl.DYNAMIC_DRAW); for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FLOATS * 4, i * 16); gl.vertexAttribDivisor(i, 1); } this.data = new Float32Array(MOST * FLOATS); this.back = new Float32Array(MOST * FLOATS);
    this.fit = new Float32Array((N + TEXT) * 2).fill(1); this.arr = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(this.LS)) + 1, gl.RGBA8, this.LS, this.LS, N + TEXT); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.wave = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.wave); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 512, 1, 0, gl.RED, gl.FLOAT, this.ear.wave); this.near(gl.LINEAR); this.dots = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.dots); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, grains()); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); this.mid = gl.createTexture(); this.cells = gl.createTexture(); this.deep = gl.createRenderbuffer(); this.fbo = gl.createFramebuffer(); this.sheet = document.createElement('canvas'); this.pen = this.sheet.getContext('2d', { willReadFrequently: true });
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
  squares() { const gl = this.gl, S = 128, over = 6, c = document.createElement('canvas'), out = new Uint8Array(GRID * GRID * N); c.width = c.height = S; const g = c.getContext('2d', { willReadFrequently: true }); this.pics.forEach((p, i) => { g.clearRect(0, 0, S, S); g.drawImage(p.image, 0, 0, S, S); const d = g.getImageData(0, 0, S, S).data, cell = S / GRID; for (let j = 0; j < GRID * GRID; j++) { const x0 = (j % GRID) * cell, y0 = Math.floor(j / GRID) * cell; let most = 0; for (let y = Math.max(0, y0 - over); y < Math.min(S, y0 + cell + over); y++) for (let x = Math.max(0, x0 - over); x < Math.min(S, x0 + cell + over); x++) most = Math.max(most, d[(y * S + x) * 4 + 3]); (p.full ||= [])[j] = d[(Math.floor(y0 + cell / 2) * S + Math.floor(x0 + cell / 2)) * 4 + 3] > 240; out[i * GRID * GRID + j] = most > 250 ? 255 : most > 1 ? 128 : 0; } });
    gl.bindTexture(gl.TEXTURE_2D, this.cells); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, GRID * GRID, N, 0, gl.RED, gl.UNSIGNED_BYTE, out); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); this.near(gl.NEAREST); }
  /* somewhere inside a picture, not on the paper round it */
  spot(i, r) { const f = this.pics[i].full.flatMap((v, j) => (v ? [j] : [])); if (!f.length) return [.5, .5]; const j = r.pick(f); return [((j % GRID) + .5) / GRID, (Math.floor(j / GRID) + .5) / GRID]; }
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
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr); if (this.stale) { gl.generateMipmap(gl.TEXTURE_2D_ARRAY); this.stale = false; } gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.dots); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.cells); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.wave); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 1, gl.RED, gl.FLOAT, this.ear.wave);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.iw, this.ih); gl.clearColor(...this.ink.subarray(0, 3), 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(m.p); gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1i(m.u.uPics, 0); gl.uniform1i(m.u.uWave, 1); gl.uniform1i(m.u.uCells, 2); gl.uniform1i(m.u.uDots, 3); gl.uniform1f(m.u.uWide, this.LS); gl.uniform2fv(m.u.uFit, this.fit); gl.uniform3fv(m.u.uInk, this.ink); gl.uniform2f(m.u.uHalf, this.W, this.H); gl.uniform1f(m.u.uPx, (this.W * 2) / this.iw);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); const n = this.count, size = n * FLOATS;
    /* Pieces lie many deep. The top ones go down first, solid parts only, so what they hide is never worked out; then the soft edges, from the back, where they show. */
    for (let i = 0; i < n; i++) this.back.set(this.data.subarray(i * FLOATS, (i + 1) * FLOATS), (n - 1 - i) * FLOATS);
    gl.disable(gl.BLEND); gl.uniform1f(m.u.uSolid, 1); gl.uniform1f(m.u.uLast, n - 1); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.back, 0, size); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6 * GRID * GRID, n);
    gl.enable(gl.BLEND); gl.depthMask(false); gl.uniform1f(m.u.uSolid, 0); gl.uniform1f(m.u.uLast, 0); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, size); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6 * GRID * GRID, n); gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h); gl.disable(gl.BLEND); gl.useProgram(l.p); gl.bindVertexArray(this.none); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.mid); gl.uniform1i(l.u.uPic, 0); gl.uniform1i(l.u.uWave, 1); const tape = this.tape * (this.name === 'tape' ? 2 : this.name === 'signal' ? .8 : this.name === 'bits' ? 0 : this.name === 'fault' ? .3 : .12); gl.uniform1f(l.u.uT, this.time % 97); gl.uniform1f(l.u.uKnock, clamp(this.knock * (.35 + this.tape))); gl.uniform1f(l.u.uTape, tape); gl.uniform1f(l.u.uSplit, (this.w / 1080) * (this.name === 'tape' || this.name === 'bits' || this.name === 'print' || this.name === 'fault' ? 0 : 1.5 + 6 * this.ear.hit * this.tape)); gl.uniform2f(l.u.uSize, this.w, this.h); gl.uniform3fv(l.u.uHi, this.ink.subarray(12, 15)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.activeTexture(gl.TEXTURE0);
  }
};

const Archive = self.Archive;
/* a file beside the page, whether the page came from a server or a disk */
const bytes = url => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'blob'; x.onload = () => (x.response?.size ? ok(x.response) : no(Error('no ' + url))); x.onerror = () => no(Error('no ' + url)); x.send(); });
/* and where a page may not read files, it can still show pictures */
const shown = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error('no ' + url)); i.src = url; }), picture = url => bytes(url).catch(() => shown(url)).then(x => createImageBitmap(x, { premultiplyAlpha: 'none' }));
const kept = new Map();
/* only the pictures in use are held on to: the whole library would fill a phone's memory */
Archive.at = '';
Archive.load = list => { for (const id of kept.keys()) if (kept.size > N * 2 && !list.some(p => p.id === id)) kept.delete(id); return Promise.all(list.map(async p => { if (!kept.has(p.id)) kept.set(p.id, p.pack ? self.ARCHIVE_PICTURES.packed(`${Archive.at}pictures/`, p).then(b => createImageBitmap(b, { premultiplyAlpha: 'none' })) : picture(`${Archive.at}pictures/${p.id}.webp`)); try { return { ...p, image: await kept.get(p.id) }; } catch (e) { kept.delete(p.id); throw e; } })); };

/* Somebody's own picture. One plain color all round it is taken away, so it can be used as a cut-out. */
Archive.own = async (file, title) => {
  const bmp = await createImageBitmap(file), k = Math.min(1, 900 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'), w = (c.width = Math.max(1, Math.round(bmp.width * k))), h = (c.height = Math.max(1, Math.round(bmp.height * k))), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); const im = g.getImageData(0, 0, w, h), d = im.data, n = w * h; let clear = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 200) clear++;
  const rim = []; for (let x = 0; x < w; x++) rim.push(x, (h - 1) * w + x); for (let y = 0; y < h; y++) rim.push(y * w, y * w + w - 1); const mid = [0, 1, 2].map(j => rim.map(i => d[i * 4 + j]).sort((a, b) => a - b)[rim.length >> 1]), off = i => Math.abs(d[i * 4] - mid[0]) + Math.abs(d[i * 4 + 1] - mid[1]) + Math.abs(d[i * 4 + 2] - mid[2]), plain = rim.filter(i => off(i) < 66).length / rim.length > .86; let kind = clear > n * .04 ? 'cut' : 'whole';
  if (kind === 'whole' && plain) { const gone = new Uint8Array(n), todo = rim.filter(i => off(i) < 66); for (const i of todo) gone[i] = 1; while (todo.length) { const i = todo.pop(), x = i % w; for (const j of [x && i - 1, x < w - 1 && i + 1, i - w, i + w]) if (j > 0 && j < n && !gone[j] && off(j) < 66) { gone[j] = 1; todo.push(j); } } let kept = 0; for (let i = 0; i < n; i++) if (!gone[i]) kept++; if (kept > n * .02 && kept < n * .92) { kind = 'cut'; let x0 = w, x1 = 0, y0 = h, y1 = 0; for (let i = 0; i < n; i++) if (gone[i]) d[i * 4 + 3] = 0; else { const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } g.putImageData(im, 0, 0); const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(c, -x0, -y0); return { kind, title, image: o }; } }
  return { kind, title, image: c };
};
Archive.PALETTES = PALETTES; Archive.LOOKS = LOOKS; Archive.MOST = N;
Archive.THEMES = { mixed: 'A bit of everything', eyes: 'Eyes', flowers: 'Wildflowers', wings: 'Wings', birds: 'Birds', animals: 'Animals', insects: 'Beetles and moths', shells: 'Shells and coral', stones: 'Crystals and fossils', skies: 'Skies and seas', ...self.ARCHIVE_PICTURES?.later, hands: 'Hands', instruments: 'Instruments', glass: 'Glass and china', rooms: 'Chairs and lamps', jewels: 'Jewels', purses: 'Beaded purses', trinkets: 'Pocket things', cards: 'Old playing cards', keepsakes: 'Buttons and fans' };
/* One hand of pictures: up to 36 dealt from the library, a different set for every seed. Mostly the theme's own
   cut-outs, with patterns and a few whole pictures from all of them. A small theme borrows a few from its neighbors. */
/* themes that came after the first library: they deal from all of it */
const LATER = self.ARCHIVE_PICTURES?.later || {};
const LENDS = { hands: ['eyes', 'jewels'], skies: ['birds', 'insects', 'shells'] };
Archive.of = (list, theme, seed = 1) => {
  if (!Object.hasOwn(LATER, theme)) list = list.first || list;
  const r = dice(seed), deal = (a, n) => { const d = [...a]; for (let i = d.length; i-- > 1; ) { const j = r.int(i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d.slice(0, n); }, kind = k => list.filter(p => p.kind === k), cuts = kind('cut'), sky = theme === 'skies';
  let own = deal(theme === 'mixed' ? cuts : cuts.filter(p => p.theme === theme), 20); if (own.length < 12) own = [...own, ...deal(cuts.filter(p => LENDS[theme]?.includes(p.theme)), sky ? 14 : 4)];
  return [...own, ...deal(kind('pattern').filter(p => theme !== 'rugs' || p.theme === 'rugs'), sky ? 8 : theme === 'rugs' ? 16 : 12), ...deal(kind('whole'), sky ? 14 : 4)].slice(0, N);
};
}
