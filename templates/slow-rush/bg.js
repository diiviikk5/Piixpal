/* Slow Rush — motion background
 * A red room slowly filling with sand, ray-marched in 3D. The dunes creep, the ripples travel with the wind,
 * sand runs down the slopes in streaks and smokes off the crests, clouds race past the window and the sun's patch swings across the floor.
 * The door opens onto the same room, and that one's door onto the next. Drag the pointer over the sand to
 * leave a trail; the wind fills it back in.
 * Set canvas.rate to change how fast time runs (1 = slow, 14 = rush).
 * Usage: <canvas data-bg></canvas> inside any positioned container, then <script src="bg.js"></script>.
 * No canvas found → a fixed full-screen one is created behind the page.
 */
(() => {
  let canvas = document.querySelector('canvas[data-bg]');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.setAttribute('data-bg', '');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:-1;display:block';
    document.body.prepend(canvas);
  }
  const gl = canvas.getContext('webgl2', { antialias:false, alpha:false, powerPreference:'high-performance' });
  if (!gl) { canvas.style.background = '#a3140a'; return; }
  addEventListener('pagehide', () => { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); });   /* free the GPU context when the page/iframe goes away */

  const vert = `#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
  const head = `#version 300 es
precision highp float;
uniform float t,tw; uniform sampler2D noiz; layout(location=0) out vec4 frag;
// Room: the left wall is x=0 (arched window), the back wall is z=0 (doorway), ceiling y=H. The camera looks into the corner.
const float H=4.15;
const float WZ=2.62, WW=.98, WS=2.42;          // window: centre z, half width, height where the arch springs
const float DX0=.42, DX1=1.62, DH=2.42;        // doorway: x range, height
const float DEEP=.34;                          // wall thickness
const float NEXT=7.6;                          // walking through the door puts you this far back in the same room
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
// value noise: one texel holds the four corners of its cell
float vn(vec2 p){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);vec4 c=texelFetch(noiz,ivec2(i)&255,0);vec2 e=mix(c.xz,c.yw,f.x);return mix(e.x,e.y,f.y);}
// the same noise with its slope: (value, d/dx, d/dy)
vec3 vnd(vec2 p){vec2 i=floor(p),f=p-i,u=f*f*(3.-2.*f),du=6.*f*(1.-f);vec4 c=texelFetch(noiz,ivec2(i)&255,0);
  float k1=c.y-c.x,k2=c.z-c.x,k3=c.x-c.y-c.z+c.w;return vec3(c.x+k1*u.x+k2*u.y+k3*u.x*u.y,du*(vec2(k1,k2)+k3*u.yx));}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return v;}
float fbm3(vec2 p){float v=0.,a=.5;for(int i=0;i<3;i++){v+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return v;}

/* ---------- the sand ---------- */
const vec2 WIND=vec2(.86,.51);                 // blows in through the window, across the floor
float smax(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return max(a,b)+h*h*k*.25;}
float dune(vec2 p){
  vec2 w=p-WIND*t*.11;
  float n=vn(w*.62)*.66+vn(w*1.35+7.)*.24;
  // the main dune: poured in at the window, its crest runs out across the room
  float along=p.x*.93+(p.y-WZ)*.36;
  float crest=p.y-(WZ-.62+p.x*.30+.30*sin(p.x*.95-t*.11)+.10*sin(p.x*2.3-t*.17));
  float fall=1.75*exp(-max(along,0.)*.27)+.05*sin(t*.13);
  float near=exp(-max(crest,0.)*.40), far=exp(-max(-crest,0.)*1.55);
  float a=fall*(crest>0.?near:far);
  // a second drift climbs through the doorway
  vec2 q=p-vec2(1.86+.05*sin(t*.09),.12);
  float b=1.22*exp(-(q.x*q.x*.62+q.y*q.y*.50))+.62*exp(-pow((p.x-4.1)*.34,2.)-pow(p.y*.62,2.));
  // and a long swell in the foreground
  float c=.50*exp(-pow((p.y-5.7-.35*sin(p.x*.5+t*.07))*.8,2.))*smoothstep(-.5,3.,p.x);
  return smax(smax(a,b,.35),c,.45)+n*.34-.02;
}
`;
  /* pass 1: the dunes as a height map, redrawn every frame (so the ray loop only does cheap texture reads) */
  const heightFrag = head + `
uniform vec2 r;
void main(){vec2 p=gl_FragCoord.xy/r*10.4-1.2;frag=vec4(dune(p),0.,0.,1.);}`;
  /* pass 2: everything about the sand that is smooth (shade, flow, how the ripples bend), also as a map */
  const mapFrag = head + `
layout(location=1) out vec4 frag2;
uniform vec2 r; uniform sampler2D hmap;
float ground(vec2 p){return textureLod(hmap,(p+1.2)/10.4,0.).r;}
// which way the sand runs at p, and how fast: downhill, pushed along by the wind, hardest where it pours in
vec2 flowAt(vec2 p){
  float e=.09,h=ground(p); vec2 g=vec2(ground(p+vec2(e,0.))-h,ground(p+vec2(0.,e))-h)/e;
  float pour=exp(-dot(p-vec2(.2,WZ),p-vec2(.2,WZ))*.22);
  return (-g*1.15/(1.+.6*length(g))+WIND*(.34+.60*pour))*(1.+.8*pour);
}
// streaks of running sand: noise carried along the flow. Two overlapping lives, so it never stretches or jumps
float stream(vec2 p,vec2 v,float fr,float tail){
  float o=0.,sp=1.15,off=vn(p*1.3);
  for(int i=0;i<2;i++){
    float ph=fract(tw/sp+float(i)*.5+off),id=floor(tw/sp+float(i)*.5+off),w=1.-abs(ph*2.-1.);
    vec2 q=p-v*ph*sp+vec2(id*3.7,id*1.9+float(i)*8.3);
    float a=vn(q*fr)+vn((q+v*tail)*fr)+vn((q-v*tail)*fr)+vn((q-v*tail*2.)*fr);
    o+=a*.25*w;
  }
  return o;
}
void main(){
  vec2 p=gl_FragCoord.xy/r*10.4-1.2; vec3 q0=vec3(p.x,ground(p),p.y);
  // the dune shades itself from the window
  float sh=1.; vec3 L=normalize(vec3(-.05,2.30,WZ)-q0); float tt=.10;
  for(int i=0;i<12;i++){vec3 q=q0+L*tt;if(q.x<0.)break;sh=min(sh,.5+6.*(q.y-ground(q.xz))/tt);tt*=1.36;}
  vec2 fv=flowAt(p);
  float warp=fbm3(p*.85+vec2(3.,-t*.03))*2.6+vn(p*3.1-WIND*t*.10)*.42;
  frag=vec4(smoothstep(0.,1.,sh),warp,stream(p,fv,7.,.10),fbm3(p*2.2));
  frag2=vec4(fv,.22+1.0*smoothstep(.25,.75,vn(p*.7+11.-WIND*t*.04)),1.);
}`;
  /* pass 3 (small): distances + dust. pass 4 (every pixel): the room */
  const roomFrag = head + `
uniform vec2 r; uniform vec2 m; uniform sampler2D trail; uniform sampler2D hmap,mapA,mapB,soft; uniform vec3 cam; uniform vec2 look; uniform float zoom; uniform vec2 shift;
float ground(vec2 p){return textureLod(hmap,(p+1.2)/10.4,0.).r;}
vec4 mA(vec2 p){return textureLod(mapA,(p+1.2)/10.4,0.);}
float sand(vec2 p,float room){return dune(p)-(room<.5?(textureLod(trail,p/7.,0.).r-.25)*.30:0.);}
/* ---------- openings ---------- */
// > 0 inside the window's arch (distance to its edge)
float arch(vec2 zy){vec2 q=vec2(abs(zy.x-WZ),zy.y);
  return q.y>WS?WW-length(vec2(q.x,q.y-WS)):WW-q.x;}
float doorIn(vec2 xy){return min(min(xy.x-DX0,DX1-xy.x),DH-xy.y);}
// the window's bars: 0 = glass, 1 = bar
float bars(vec2 zy,float s){
  float z=(zy.x-WZ)/WW,y=zy.y,b=0.;
  float up=smoothstep(-s,s,y-1.92);
  float g=abs(fract(z*3.)-.5);                              // glazing bars in the top half
  b=max(b,up*smoothstep(.5-.055-s*2.,.5-.045+s*.5,g));
  b=max(b,up*(1.-smoothstep(.018,.018+s,abs(y-2.44))));
  b=max(b,1.-smoothstep(.045,.045+s,abs(y-1.90)));          // the heavy rail
  b=max(b,(1.-up)*(1.-smoothstep(.035,.035+s,abs(z*WW-.42))));  // one post below it
  return b;
}
/* ---------- light ---------- */
vec3 SUN; vec3 WIN;
// sunlight reaching p through the window (soft with distance), bars included
float sunAt(vec3 p){
  if(p.x<0.)return 1.;
  float k=p.x/-SUN.x; vec3 q=p+SUN*k;
  float s=.014+.021*k;
  float a=smoothstep(-s,s,arch(q.zy));
  return a*(1.-bars(q.zy,s*.8)*.85);
}
// glow of the whole bright window on a surface
float skyAt(vec3 p,vec3 n){vec3 d=WIN-p;float l2=dot(d,d);d/=sqrt(l2);
  return max(dot(n,d)*.8+.2,0.)*(.25+.75*max(d.x*-1.,0.))*2.6/(l2+.9);}
vec3 sky(vec3 d){
  vec2 u=d.zy/max(-d.x,.1);
  vec3 c=mix(vec3(.42,.74,.76),vec3(.045,.30,.38),smoothstep(-.06,.34,u.y));
  vec2 q=u*vec2(1.7,3.1)+vec2(t*.055,0.);
  float f=fbm(q+fbm3(q*1.7-t*.03)*.55);
  float cl=smoothstep(.50,.66,f+.13*smoothstep(.30,-.05,u.y));
  c=mix(c,mix(vec3(.86,.80,.70),vec3(1.12,1.08,.96),smoothstep(.5,.85,f)),cl);
  return mix(c,vec3(1.75,1.50,1.12),smoothstep(.10,-.14,u.y));                 // the glare over the desert outside
}
/* ---------- surfaces ---------- */
vec3 plaster(vec2 u,vec3 p,vec3 n,float seed){
  float a=fbm(u*1.1+seed),b=fbm(u*5.+seed*2.);
  vec3 c=mix(vec3(.60,.028,.012),vec3(.83,.062,.020),smoothstep(.25,.75,a));
  vec3 gr=vnd(u*58.+seed)*.6+vnd(u*140.)*.4; c*=1.+(gr.x-.5)*.22+(gr.y+gr.z)*.045;            // brushed, gritty paint
  c*=.86+.28*b;
  c=mix(c,vec3(.36,.02,.012),smoothstep(.62,.8,fbm3(u*vec2(2.2,.55)+seed+9.))*.35);          // damp stains
  float cr=abs(u.y-2.92-.05*sin(u.x*1.3+seed)-.10*(fbm3(vec2(u.x*2.1,seed))-.5));             // one long crack
  c*=1.-.50*smoothstep(.014,.002,cr)*smoothstep(.35,.6,vn(vec2(u.x*1.7,seed)));
  float g=.17+.33*skyAt(p,n)+.16*exp(-max(p.y-ground(p.xz),0.)*1.1);
  c*=g*(1.-.30*smoothstep(2.4,H,p.y));
  c+=vec3(.95,.16,.05)*sunAt(p+n*.01)*max(dot(n,SUN),0.)*1.35;
  return c;
}
vec3 woodCol(float lit){return mix(vec3(.30,.055,.02),vec3(1.02,.54,.31),lit);}
// ripple profile: a long back and a short steep lee. (height, slope per unit of phase)
vec2 wave(float ph){float f=fract(ph);bool up=f<.74;float w=up?f/.74:(1.-f)/.26;return vec2(w*w*(3.-2.*w),6.*w*(1.-w)*(up?1./.74:-1./.26));}
// single grains, always about a pixel and a half wide however near or far the sand is: (value, slope)
vec3 grains(vec2 p,float px){
  float l=max(log2(px*1.35/.0016),0.),k=floor(l),f=l-k,s=.0016*exp2(k);
  p=mat2(.8,.6,-.6,.8)*p;
  return mix(vnd(p/s),vnd(p/(s*2.)),f);
}
vec3 shadeSand(vec3 p,vec3 ro,vec3 rd,float dist,float room){
  float px=dist/(r.y*zoom);                       // the size of a pixel out there
  vec2 e=vec2(.02+dist*.0010,0.);
  float h0=sand(p.xz,room);
  vec3 n=normalize(vec3(h0-sand(p.xz+e.xy,room),e.x,h0-sand(p.xz+e.yx,room)));
  float slope=n.y, wide=px/max(sqrt(max(dot(n,-rd),0.)),.22);
  vec4 A=mA(p.xz),B=textureLod(mapB,(p.xz+1.2)/10.4,0.);
  vec2 te=vec2(.032,0.);
  vec4 ax=mA(p.xz+te.xy)-mA(p.xz-te.xy),ay=mA(p.xz+te.yx)-mA(p.xz-te.yx);
  vec2 gw=vec2(ax.y,ay.y)/.064,gf=vec2(ax.z,ay.z)/.064;
  // wind ripples travelling downwind, and a finer set riding on them
  float fade=smoothstep(.62,.9,slope)*smoothstep(.030,.010,wide)*mix(.45,1.,smoothstep(9.,4.5,dist));
  float ph=dot(p.xz,WIND)*8.6+A.y*1.7-t*1.05; vec2 gp=WIND*8.6+gw*1.7;
  vec2 w1=wave(ph); float am=.0118*B.z*fade;
  vec2 w2=wave(ph*3.+vn(p.xz*9.)*.9); float am2=.0013*B.z*fade*smoothstep(.009,.003,wide);
  n=normalize(n-vec3(gp.x,0.,gp.y)*(w1.y*am+w2.y*am2*3.));
  // running sand: broad tongues as relief, and the grains themselves carried along by the flow
  vec2 fv=B.xy; float run=smoothstep(.08,.60,length(fv));
  n=normalize(n-vec3(gf.x,0.,gf.y)*.050*run);
  vec3 g=vec3(0.); float fine=0.,sp=.62,pw=0.;
  for(int i=0;i<2;i++){                           // two short overlapping lives, so the grains stay round
    float a=tw/sp+float(i)*.5,u=fract(a),id=floor(a),w=1.-abs(u*2.-1.);
    vec2 q=p.xz-fv*u*sp+vec2(id*3.7,id*1.9+float(i)*8.3);
    g+=(grains(q,wide)-vec3(.5,0.,0.))*w; pw+=w*w;
    fine+=(vn(q*46.)+vn((q-fv*.040)*46.))*.5*w;
  }
  g/=sqrt(pw);                                    // same contrast all through the cross-fade
  float near=smoothstep(.022,.004,wide);
  n=normalize(n-vec3(g.y,0.,g.z)*mix(.14,.26,near));
  vec3 alb=mix(vec3(.64,.275,.155),vec3(.88,.475,.30),A.w*.6+w1.x*.34*fade);
  alb*=1.-.13*fade*(1.-smoothstep(0.,.35,w1.x));                                             // the troughs hold a little shade
  alb*=1.+g.x*mix(.60,1.05,near);
  alb=mix(alb,alb*vec3(.50,.40,.40),smoothstep(.30,.42,g.x)*.55);                            // the odd dark grain
  alb*=1.+run*((A.z-.46)*.48+(fine-.5)*.62*smoothstep(.020,.006,wide));
  float sh=A.x;
  float sky_=skyAt(p,n)*sh;
  float sun=sunAt(p+vec3(0.,.02,0.))*max(dot(n,SUN),0.);
  vec3 c=alb*(vec3(.050,.012,.010)+vec3(.13,.022,.012)*(.5+.5*n.y));                          // the red room's bounce
  c+=alb*vec3(1.30,.86,.60)*sky_*.95;
  c+=alb*vec3(2.15,1.52,1.02)*sun*mix(.35,1.,sh);
  // glitter
  vec2 gc=floor(p.xz/(.0045*exp2(ceil(max(log2(wide*1.3/.0045),0.))))); float gli=h21(gc);
  c+=vec3(1.,.82,.58)*step(.996,gli)*pow(.5+.5*sin(tw*2.+gli*4000.),8.)*(sky_+sun)*smoothstep(.02,.006,wide)*1.3;
  return c;
}
/* ---------- one room: find what the ray hits (no shading yet, so the room behind the door costs almost nothing) ---------- */
const float WALL_W=0.,WALL_D=1.,CEIL=2.,WALL_R=3.,LEAF=4.,SAND=5.,JAMB=6.,NEXT_ROOM=7.;
vec2 leafAx(){float an=2.18+.05*sin(tw*.35)+.02*sin(tw*.9);return vec2(cos(an),sin(an));}   // the door creaks in the draught
vec2 trace(vec3 ro,vec3 rd,float from){                   // -> distance, material
  float tx=rd.x<0.?-ro.x/rd.x:1e5, tz=rd.z<0.?-ro.z/rd.z:1e5, tc=rd.y>0.?(H-ro.y)/rd.y:1e5, tr=rd.x>0.?(9.-ro.x)/rd.x:1e5;
  vec2 h=vec2(tr,WALL_R);
  if(tc<h.x)h=vec2(tc,CEIL);
  if(tx<h.x)h=vec2(tx,WALL_W);
  if(tz<h.x){h=vec2(tz,WALL_D);
    if(doorIn((ro+rd*tz).xy)>0.){float t2=(-DEEP-ro.z)/rd.z;h=vec2(t2,doorIn((ro+rd*t2).xy)>0.?NEXT_ROOM:JAMB);}}
  vec2 ax=leafAx(),hp=vec2(DX0-.03,.04),nn=vec2(-ax.y,ax.x); float tl=dot(hp-ro.xz,nn)/dot(rd.xz,nn);
  if(tl>0.&&tl<h.x){vec3 p=ro+rd*tl;float u=dot(p.xz-hp,ax);if(u>0.&&u<1.12&&p.y<DH-.03)h=vec2(tl,LEAF);}
  // the sand: march the height map
  float tm=max(from,.02),pv=tm,hp_=0.,tMax=h.y==WALL_W&&arch((ro+rd*h.x).zy)>0.?h.x-1.2/min(rd.x,-.05):h.x; if(rd.y>0.)tMax=min(tMax,(2.9-ro.y)/rd.y);
  for(int i=0;i<90;i++){
    vec3 q=ro+rd*tm; float g=q.y-ground(q.xz);
    if(g<.0012*tm){float ts=mix(pv,tm,hp_/max(hp_-g,1e-4));vec3 p=ro+rd*ts;h=vec2(ts,SAND);break;}
    pv=tm;hp_=g;tm+=max(g*.52,.010+tm*.0018);
    if(tm>tMax)break;
  }
  return h;
}
vec3 shade(vec3 ro,vec3 rd,vec2 h,float id){
  float k=h.y,d=h.x; vec3 p=ro+rd*d;
  if(k==SAND){if(arch(p.zy)<.02&&p.x>-.05)p.x=max(p.x,.004); vec3 c=shadeSand(p,ro,rd,d,id);return p.x<0.?mix(c,vec3(1.15,.78,.50),smoothstep(0.,-.45,p.x)*.8):c;}
  if(k==LEAF||k==JAMB){
    float lit=k==LEAF?.24+.62*skyAt(p,vec3(-.35,0.,.93)):.26+.35*skyAt(p,vec3(0.,0.,1.));
    vec3 c=woodCol(lit); if(k==JAMB)return c;
    float u=dot(p.xz-vec2(DX0-.03,.04),leafAx());
    c*=.92+.13*vn(vec2(u*60.,p.y*2.5));
    float gx=abs(abs(u-.56)-.255)-.175,dd=min(max(gx,abs(p.y-1.92)-.30),max(gx,abs(p.y-.98)-.44));
    c*=1.-.38*smoothstep(.026,.004,abs(dd)); c*=dd<0.?.90:1.;
    c*=1.-.6*smoothstep(.022,.0,min(u,1.12-u));
    return mix(c,vec3(.09,.03,.02),smoothstep(.036,.026,length(vec2(u-1.02,p.y-1.24))));
  }
  if(k==NEXT_ROOM)return vec3(.56,.045,.02);
  // plaster: one call for all four surfaces
  bool W=k==WALL_W,D=k==WALL_D,C=k==CEIL;
  vec2 u=W?p.zy:D?p.xy+vec2(4.,0.):C?p.xz+20.:p.zy+30.; vec3 n=W?vec3(1.,0.,0.):D?vec3(0.,0.,1.):C?vec3(0.,-1.,0.):vec3(-1.,0.,0.);
  vec3 c=plaster(u,p,n,1.+k*4.); if(C)c*=1.25;
  if(W){
    float a=arch(p.zy),px=d*.0016;
    c=mix(c,vec3(.95,.24,.12)*(.42+.35*smoothstep(1.2,3.4,p.y)),smoothstep(.115+px,.10,-a)*step(a,0.));
    c*=1.-.45*smoothstep(.035,0.,abs(-a-.118));
    if(a>0.){
      vec3 q=ro+rd*((-DEEP-ro.x)/rd.x),b=ro+rd*((-.17-ro.x)/rd.x);
      if(arch(q.zy)>0.)c=mix(sky(rd)*.62,vec3(.74,.13,.06),bars(b.zy,px*1.1)*.96);
      else c=vec3(1.06,.62,.38)*(.72+.25*vn(q.yz*5.));     // the thickness of the wall, catching the light
    }
  }
  if(D){
    vec2 dq=vec2(max(max(DX0-p.x,p.x-DX1),0.),max(p.y-DH,0.)); float o=max(dq.x,dq.y),lit=.28+.55*skyAt(p,vec3(-.25,0.,.97));
    vec3 trim=woodCol(lit)*(.93+.12*vn(p.xy*vec2(9.,40.)));
    trim*=1.-.35*smoothstep(.012,0.,abs(o-.105))-.25*smoothstep(.010,0.,abs(o-.03));
    c*=1.-.40*smoothstep(.26,.17,o);
    c=mix(c,trim,smoothstep(.172+d*.0014,.168,o));
    c*=1.-.55*smoothstep(.013,.004,abs(p.x-2.06-.008*sin(p.y*5.)))*step(1.35,p.y);          // an old cable and its switch
    float sw=length(p.xy-vec2(2.06,1.36)); c=mix(c,vec3(.10,.03,.025),smoothstep(.062,.050,sw));
  }
  return c;
}
// sunbeam + sand smoke, gathered along the ray
vec3 dust(vec3 ro,vec3 rd,float len,float j){
  vec3 acc=vec3(0.); float L=min(len,10.),st=L/22.;
  for(int i=0;i<22;i++){
    vec3 p=ro+rd*st*(float(i)+j);
    if(p.x<0.)continue;
    float s=sunAt(p);
    float mote=.55+.9*vn(p.xz*1.9+vec2(p.y*1.7-tw*.10,tw*.12));
    acc+=vec3(1.,.55,.32)*s*mote*st*.085;
    float g=p.y-ground(p.xz);                    // blown sand hugging the ground, streaming downwind
    if(g>-.05&&g<.6){
      vec2 w=vec2(dot(p.xz,WIND),dot(p.xz,vec2(-WIND.y,WIND.x)));
      float sm=vn(vec2(w.x*1.5-tw*1.55,w.y*6.+g*5.))*vn(vec2(w.x*.55-tw*.75,w.y*1.4));
      float d=smoothstep(.22,.62,sm)*exp(-max(g,0.)*6.5);
      acc+=vec3(1.,.50,.29)*d*st*(.05+.50*s+.30*skyAt(p,vec3(0.,1.,0.)));
    }
  }
  return acc;
}
vec3 film(vec3 c){c=max(c,0.);c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(1./2.2));}
void main(){
  // the sun swings slowly, dragging the window's shape over the dunes
  float day=.5+.5*sin(t*.075-.6);
  SUN=normalize(vec3(-1.,mix(.50,.86,day),mix(.34,-.62,day)));
  WIN=vec3(-.05,1.95,WZ);
  vec2 uv=(gl_FragCoord.xy-.5*r)/r.y-shift;
  vec2 pm=m-.5;
  float yaw=look.x+pm.x*.10+.018*sin(tw*.10), pit=look.y+pm.y*.05+.008*sin(tw*.13);
  vec3 ro=cam+vec3(pm.x*.30+.06*sin(tw*.08),.05*sin(tw*.11),0.);
  vec3 fw=vec3(-sin(yaw)*cos(pit),sin(pit),-cos(yaw)*cos(pit));
  vec3 rt=normalize(cross(fw,vec3(0.,1.,0.))),up=cross(rt,fw);
  vec3 rd=normalize(fw*zoom+rt*uv.x+up*uv.y);
#ifdef SOFT
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float d0=trace(ro,rd,0.).x; frag=vec4(dust(ro,rd,d0,ign),d0);
#else
  // the small pass already knows roughly how far everything is: start the march just short of that
  ivec2 sz=textureSize(soft,0); vec2 sp=gl_FragCoord.xy/r*vec2(sz)-.5; ivec2 si=ivec2(floor(sp)); vec2 sf=sp-vec2(si);
  vec4 S[4]; float mn=1e5,mz=0.;
  for(int i=0;i<4;i++){S[i]=texelFetch(soft,clamp(si+ivec2(i&1,i>>1),ivec2(0),sz-1),0);mn=min(mn,S[i].a);mz=max(mz,S[i].a);}
  mn=min(mn,min(texelFetch(soft,clamp(si+ivec2(0,-1),ivec2(0),sz-1),0).a,texelFetch(soft,clamp(si+ivec2(1,-1),ivec2(0),sz-1),0).a));
  // one ray per pixel; four where something ends (a crest, the door, the window), so outlines are smooth
  vec3 col=vec3(0.); int rays=mz>mn*1.07?4:1;
  for(int a=0;a<rays;a++){
    vec2 jit=a==0?vec2(.12,-.12):a==1?vec2(-.38,.12):a==2?vec2(.38,.38):vec2(-.12,-.38);
    rd=normalize(fw*zoom+rt*(uv.x+jit.x/r.y)+up*(uv.y+jit.y/r.y));
    vec3 o=ro; float id=0.;
    vec2 h=trace(o,rd,mn*.90-.05); float first=h.x;
    if(h.y==NEXT_ROOM){o+=rd*h.x;o.z+=NEXT;o.x+=.55;id=1.;h=trace(o,rd,0.);}      // through the door: the same room again
    vec3 c1=shade(o,rd,h,id);
    if(id>0.)c1=mix(c1,vec3(.85,.14,.06),.16)*1.2;
    vec4 ds=vec4(0.); ivec2 sc=ivec2(floor(sp+.5)); vec2 so=sp-vec2(sc);
    for(int i=0;i<9;i++){
      ivec2 k=ivec2(i%3,i/3)-1; vec4 v=texelFetch(soft,clamp(sc+k,ivec2(0),sz-1),0); vec2 a=max(1.5-abs(vec2(k)-so),0.);
      ds+=vec4(v.rgb,1.)*(a.x*a.y/(.02+abs(v.a-first)/first)+1e-5);
    }
    c1+=ds.rgb/ds.a;
    if(a==0&&h.y==WALL_W&&id<.5){float w=first/(r.y*zoom)*2.5;vec3 q=ro+rd*first,b=ro+rd*((-DEEP-ro.x)/rd.x);if(min(abs(arch(q.zy)),abs(arch(b.zy)))<w)rays=4;}
    c1=max(c1,0.); col+=c1/(1.+max(c1.r,max(c1.g,c1.b)));
  }
  col/=float(rays); col/=max(1.-max(col.r,max(col.g,col.b)),.02);
  // the window blooms
  vec3 wd=normalize(WIN+vec3(0.,.1,0.)-ro); float b=max(dot(wd,rd),0.);
  col+=vec3(1.,.42,.22)*pow(b,26.)*.12+vec3(1.,.75,.5)*pow(b,140.)*.05;
  vec2 q=gl_FragCoord.xy/r-.5;
  col*=1.-.55*smoothstep(.25,1.0,length(q*vec2(1.15,1.05)));
  col=film(col*1.18);
  col+=(h21(gl_FragCoord.xy+fract(tw*7.)*91.)-.5)*.020;
  frag=vec4(col,1.);
#endif
}
`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const par = gl.getExtension('KHR_parallel_shader_compile');   /* compile off the main thread where we can */
  const link = src => {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vert)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, src));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    return p;
  };
  /* the maps need a float render target (every WebGL2 device of the last years has one) */
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) { canvas.style.background = '#a3140a'; return; }
  const HS = 512, SOFT = 3;                                    /* map size; the small pass is 1/3 of the picture each way */
  const target = (unit, count, filter) => {
    const f = gl.createFramebuffer(), tex = [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    for (let i = 0; i < count; i++) {
      tex[i] = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit + i); gl.bindTexture(gl.TEXTURE_2D, tex[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, HS, HS, 0, gl.RGBA, gl.HALF_FLOAT, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex[i], 0);
    }
    gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE0);
    return f;
  };
  /* texture units: 0 trail, 1 heights, 2 noise, 3+4 sand maps, 5 small pass */
  const fH = target(1, 1, gl.LINEAR), fM = target(3, 2, gl.LINEAR), fS = target(5, 1, gl.NEAREST);
  const progs = [heightFrag, mapFrag, roomFrag.replace('precision highp float;', 'precision highp float;\n#define SOFT'), roomFrag].map(link);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  /* random numbers for the noise: each texel carries itself and its three neighbours */
  const RND = new Uint8Array(65536);
  { const M = 256, v = RND, q = new Uint8Array(M * M * 4); let sd = 7;
    for (let i = 0; i < v.length; i++) { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; v[i] = sd >>> 24; }
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) { const X = (x + 1) % M, Y = (y + 1) % M; q.set([v[y * M + x], v[y * M + X], v[Y * M + x], v[Y * M + X]], (y * M + x) * 4); }
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, M, M, 0, gl.RGBA, gl.UNSIGNED_BYTE, q);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0); }
  let U = [], ready = false;
  const setup = () => {
    for (const p of progs) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(p) || gl.getShaderInfoLog(gl.getAttachedShaders(p)[1])); return; }
    U = progs.map(p => {
      gl.useProgram(p); const u = {};
      for (const n of ['r', 't', 'tw', 'm', 'cam', 'look', 'zoom', 'shift']) u[n] = gl.getUniformLocation(p, n);
      Object.entries({ trail: 0, hmap: 1, noiz: 2, mapA: 3, mapB: 4, soft: 5 }).forEach(([n, i]) => gl.uniform1i(gl.getUniformLocation(p, n), i));
      return u;
    });
    ready = true;
  };
  canvas.style.opacity = 0; canvas.style.transition = 'opacity 1.2s ease';

  /* ---------- the trail you leave: a small height field over the floor (7 x 7 m), slowly filled by the wind ---------- */
  const N = 256, dig = new Float32Array(N * N), px = new Uint8Array(N * N).fill(64);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const upload = () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, px);
  upload();
  /* the same dunes as the shader's dune(), so the pointer lands on the real surface */
  const mix = (a, b, k) => a + (b - a) * k, smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * .25; };
  const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f *= f * (3 - 2 * f); g *= g * (3 - 2 * g); const n = (a, b) => RND[((b & 255) << 8) | (a & 255)] / 255; return mix(mix(n(i, j), n(i + 1, j), f), mix(n(i, j + 1), n(i + 1, j + 1), f), g); };
  const dune = (x, z, t) => {
    const { sin, exp, max } = Math, wx = x - .0946 * t, wz = z - .0561 * t;
    const n = vn(wx * .62, wz * .62) * .66 + vn(wx * 1.35 + 7, wz * 1.35 + 7) * .24;
    const al = x * .93 + (z - 2.62) * .36, cr = z - (2 + x * .3 + .3 * sin(x * .95 - t * .11) + .1 * sin(x * 2.3 - t * .17));
    const a = (1.75 * exp(-max(al, 0) * .27) + .05 * sin(t * .13)) * (cr > 0 ? exp(-cr * .4) : exp(cr * 1.55));
    const qx = x - 1.86 - .05 * sin(t * .09), qz = z - .12;
    const b = 1.22 * exp(-(qx * qx * .62 + qz * qz * .5)) + .62 * exp(-(((x - 4.1) * .34) ** 2) - (z * .62) ** 2);
    const s = Math.min(1, max(0, (x + .5) / 3.5)), c = .5 * exp(-(((z - 5.7 - .35 * sin(x * .5 + t * .07)) * .8) ** 2)) * s * s * (3 - 2 * s);
    return smax(smax(a, b, .35), c, .45) + n * .34 - .02;
  };
  let wet = false;
  const press = (x, z) => {                      /* a furrow with a raised rim */
    const cx = x / 7 * N, cz = z / 7 * N, R = 9.5;
    for (let j = Math.max(2, cz - 20 | 0); j < Math.min(N - 2, cz + 21); j++) for (let i = Math.max(2, cx - 20 | 0); i < Math.min(N - 2, cx + 21); i++) {
      const d = Math.hypot(i - cx, j - cz) / R, v = d < 1 ? .62 * (1 - d * d) : -.13 * Math.exp(-(((d - 1.3) / .28) ** 2)), k = j * N + i;
      dig[k] = v > 0 ? Math.max(dig[k], v) : dig[k] > .05 ? dig[k] : Math.min(dig[k], v);
    }
    wet = true;
  };
  const heal = dt => {
    if (!wet) return;
    const k = Math.exp(-dt / 5); let any = 0;
    for (let i = 0; i < dig.length; i++) { dig[i] *= k; const a = Math.abs(dig[i]); if (a > .004) any = 1; px[i] = Math.max(0, Math.min(255, 64 + dig[i] * 255)); }
    wet = !!any; upload();
  };

  /* ---------- framing: wide screens see the whole corner, tall ones lean in on the window ---------- */
  let cam = [4.7, 2.02, 6.55], look = [.56, -.035], zoom = .92, shift = [0, 0];
  const frameFor = a => {
    if (a > 1.1) { cam = [4.7, 2.02, 6.55]; look = [.56, -.035]; zoom = Math.min(1.02, .52 * a); shift = [0, 0]; }
    else { cam = [4.3, 2.1, 6.3]; look = [.80, -.02]; zoom = .74; shift = [0, -.215]; }
  };

  /* render scale: 1 = every physical pixel of the screen. Steps down if the GPU can't keep up, and back up when it can */
  const MIN = .5, STEP = .88, PRE = /[?&]preview/.test(location.search) ? .5 : 1;
  let scale = 1, top = 1, calm = 0, sw = 2, shh = 2;
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(devicePixelRatio || 1, 2, Math.sqrt(8.3e6 / Math.max(1, w * h))) * scale * PRE;   /* 4K at most */
    canvas.width = Math.max(2, Math.round(w * d)); canvas.height = Math.max(2, Math.round(h * d)); frameFor(canvas.width / canvas.height);
    sw = Math.ceil(canvas.width / SOFT); shh = Math.ceil(canvas.height / SOFT);
    gl.activeTexture(gl.TEXTURE5); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, shh, 0, gl.RGBA, gl.HALF_FLOAT, null); gl.activeTexture(gl.TEXTURE0);
  };
  const adapt = ms => {                          /* ms = the median of the last 40 frames, so one hitch never costs sharpness */
    if (ms > 23 && scale > MIN) { if (calm < 0) top = scale * STEP; scale = Math.max(MIN, scale * STEP); calm = 0; resize(); }
    else if (ms < 17.5 && scale < top - .01) { if (++calm > 5) { scale = Math.min(top, scale / STEP); calm = -3; resize(); } }
    else if (calm < 0) calm++;
  };
  new ResizeObserver(resize).observe(canvas); resize();

  let mx = .5, my = .5, tx = mx, ty = my, visible = true, prev = null;
  addEventListener('pointermove', e => {
    const b = canvas.getBoundingClientRect(); tx = (e.clientX - b.left) / b.width; ty = 1 - (e.clientY - b.top) / b.height;
    if (still || tx < 0 || tx > 1 || ty < 0 || ty > 1) return;
    /* where the pointer meets the sand */
    const u = (tx - .5) * b.width / b.height - shift[0], v = ty - .5 - shift[1], yaw = look[0] + (mx - .5) * .1, pit = look[1] + (my - .5) * .05;
    const f = [-Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)], rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const up = [-rz * f[1], rz * f[0] - rx * f[2], rx * f[1]];
    const d = [f[0] * zoom + rx * u + up[0] * v, f[1] * zoom + up[1] * v, f[2] * zoom + rz * u + up[2] * v];
    const ox = cam[0] + (mx - .5) * .3; let k = .3, hit = null;
    for (let i = 0; i < 160 && k < 14; i++) {
      const X = ox + d[0] * k, Y = cam[1] + d[1] * k, Z = cam[2] + d[2] * k;
      if (X < .1 || Z < .1) break;
      const g = Y - dune(X, Z, clock);
      if (g < .01) { hit = [X, Z]; break; }
      k += Math.max(g * .5, .012);
    }
    if (!hit || hit[0] > 6.9 || hit[1] > 6.9) { prev = null; return; }
    /* join up quick strokes, but don't draw across the gap between two dunes */
    const far = prev ? Math.hypot(hit[0] - prev[0], hit[1] - prev[1]) : 9, n = far < 1.4 ? Math.ceil(far / .03) : 1;
    for (let i = 1; i <= n; i++) press(n > 1 ? mix(prev[0], hit[0], i / n) : hit[0], n > 1 ? mix(prev[1], hit[1], i / n) : hit[1]);
    prev = hit;
  }, { passive: true });
  new IntersectionObserver(([e]) => visible = e.isIntersecting).observe(canvas);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let clock = 24, wind = 24, rate = 1;                        /* starts with the sun on the sand */
  let last = 0, times = [];
  const frame = now => {
    requestAnimationFrame(frame);
    if (!ready) {
      if (par && !progs.every(p => gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) return;
      setup(); if (!ready) return;
      canvas.style.opacity = 1; canvas.dataset.ready = '';
    }
    if (!visible) { last = 0; return; }
    const dt = last ? Math.min(.1, (now - last) / 1000) : .016;
    if (last && canvas.time == null && !document.hidden && times.push(now - last) === 40) { adapt(times.sort((a, b) => a - b)[20]); times = []; }
    last = now;
    mx += (tx - mx) * .04; my += (ty - my) * .04;
    rate += ((canvas.rate || 1) - rate) * Math.min(1, dt * 2.5); clock += dt * rate; wind += dt * Math.sqrt(rate);
    heal(dt * Math.sqrt(rate));
    const T = canvas.time != null ? canvas.time : still ? 34 : clock;
    const W = canvas.time != null || still ? T : wind;
    [[fH, HS, HS], [fM, HS, HS], [fS, sw, shh], [null, canvas.width, canvas.height]].forEach(([f, w, h], i) => {
      const u = U[i];
      gl.useProgram(progs[i]); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, w, h);
      gl.uniform2f(u.r, w, h); gl.uniform1f(u.t, T); gl.uniform1f(u.tw, W);
      if (i > 1) { gl.uniform2f(u.m, mx, my); gl.uniform3f(u.cam, ...cam); gl.uniform2f(u.look, ...look); gl.uniform1f(u.zoom, zoom); gl.uniform2f(u.shift, ...shift); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
  };
  requestAnimationFrame(frame);
})();
