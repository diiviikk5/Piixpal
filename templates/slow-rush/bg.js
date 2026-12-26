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
uniform float t,tw; uniform sampler2D noiz; out vec4 frag;
// Room: the left wall is x=0 (arched window), the back wall is z=0 (doorway), ceiling y=H. The camera looks into the corner.
const float H=4.15;
const float WZ=2.62, WW=.98, WS=2.42;          // window: centre z, half width, height where the arch springs
const float DX0=.42, DX1=1.62, DH=2.42;        // doorway: x range, height
const float DEEP=.34;                          // wall thickness
const float NEXT=7.6;                          // walking through the door puts you this far back in the same room
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
// value noise: one texel holds the four corners of its cell
float vn(vec2 p){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);vec4 c=texelFetch(noiz,ivec2(i)&255,0);vec2 e=mix(c.xz,c.yw,f.x);return mix(e.x,e.y,f.y);}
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
  /* pass 2: the room */
  const roomFrag = head + `
uniform vec2 r; uniform vec2 m; uniform sampler2D trail; uniform sampler2D hmap; uniform vec3 cam; uniform vec2 look; uniform float zoom; uniform vec2 shift;
float ground(vec2 p){
#ifdef BAKED
  return textureLod(hmap,(p+1.2)/10.4,0.).r;
#else
  return dune(p);
#endif
}
float sand(vec2 p,float room){return dune(p)-(room<.5?(textureLod(trail,p/7.,0.).r-.25)*.30:0.);}
// wind ripples: asymmetric little waves that travel downwind and fork where the ground bends them
float ripple(vec2 p){
  float warp=fbm3(p*.85+vec2(3.,-t*.03))*2.6+vn(p*3.1-WIND*t*.10)*.42;
  float ph=dot(p,WIND)*8.6+warp*1.7-t*1.05;
  float f=fract(ph); float w=f<.72?f/.72:(1.-f)/.28;
  return w*w*(3.-2.*w);
}
float ripAmp(vec2 p){return .55+.75*smoothstep(.25,.7,vn(p*.7+11.-WIND*t*.04));}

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
  float s=.03+.035*k;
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
vec3 shadeSand(vec3 p,vec3 ro,float dist,float room){
  vec2 e=vec2(.02+dist*.0016,0.);
  float h0=sand(p.xz,room);
  vec3 n=normalize(vec3(h0-sand(p.xz+e.xy,room),e.x,h0-sand(p.xz+e.yx,room)));
  float slope=n.y;
  // ripples as fine relief on top, fading with distance and on the steep slip faces
  float fade=smoothstep(9.,3.,dist)*smoothstep(.62,.9,slope);
  float re=.016+dist*.0016, r0=ripple(p.xz), am=.0105*ripAmp(p.xz)*fade;
  vec2 rg=vec2(ripple(p.xz+vec2(re,0.))-r0,ripple(p.xz+vec2(0.,re))-r0)/re;
  n=normalize(n-vec3(rg.x,0.,rg.y)*am);
  // running sand: broad tongues you see as relief, fine streaks you see as grain
  vec2 fv=flowAt(p.xz); float run=smoothstep(.08,.60,length(fv)),fe=.035+dist*.002;
  float f0=stream(p.xz,fv,7.,.10); vec2 fg=vec2(stream(p.xz+vec2(fe,0.),fv,7.,.10)-f0,stream(p.xz+vec2(0.,fe),fv,7.,.10)-f0)/fe;
  n=normalize(n-vec3(fg.x,0.,fg.y)*.068*run);
  float fine=stream(p.xz,fv,34.,.035)*smoothstep(9.,2.5,dist);
  // grains sliding down the slip faces
  vec2 dn=n.xz/max(length(n.xz),.02);
  float slide=vn(vec2(dot(p.xz,vec2(-dn.y,dn.x))*26.,dot(p.xz,dn)*3.-tw*.9));
  float slip=smoothstep(.90,.70,slope);
  vec3 alb=mix(vec3(.66,.29,.165),vec3(.86,.46,.29),fbm3(p.xz*2.2)*.6+r0*.30*fade);
  alb*=.93+.14*h21(floor(p.xz*330.));
  alb*=1.+slip*(slide-.5)*.34;
  alb*=1.+run*((f0-.46)*.75+(fine-.44)*.95);
  // the dune shades itself from the window
  float sh=1.; vec3 L=normalize(WIN+vec3(0.,.35,0.)-p); float tt=.10;
  for(int i=0;i<9;i++){vec3 q=p+L*tt;if(q.x<0.)break;sh=min(sh,.5+6.*(q.y-ground(q.xz))/tt);tt*=1.48;}
  sh=smoothstep(0.,1.,sh);
  float sky_=skyAt(p,n)*sh;
  float sun=sunAt(p+vec3(0.,.02,0.))*max(dot(n,SUN),0.);
  vec3 c=alb*(vec3(.050,.012,.010)+vec3(.13,.022,.012)*(.5+.5*n.y));                          // the red room's bounce
  c+=alb*vec3(1.30,.86,.60)*sky_*.95;
  c+=alb*vec3(2.15,1.52,1.02)*sun*mix(.35,1.,sh);
  // glitter
  vec2 gc=floor(p.xz*150.);float gli=h21(gc);
  c+=vec3(1.,.8,.55)*step(.9965,gli)*pow(.5+.5*sin(tw*2.+gli*4000.),8.)*(sky_+sun)*smoothstep(6.,1.5,dist)*.9;
  return c;
}
/* ---------- one room: find what the ray hits (no shading yet, so the room behind the door costs almost nothing) ---------- */
const float WALL_W=0.,WALL_D=1.,CEIL=2.,WALL_R=3.,LEAF=4.,SAND=5.,JAMB=6.,NEXT_ROOM=7.;
vec2 leafAx(){float an=2.18+.05*sin(tw*.35)+.02*sin(tw*.9);return vec2(cos(an),sin(an));}   // the door creaks in the draught
vec2 trace(vec3 ro,vec3 rd){                   // -> distance, material
  float tx=rd.x<0.?-ro.x/rd.x:1e5, tz=rd.z<0.?-ro.z/rd.z:1e5, tc=rd.y>0.?(H-ro.y)/rd.y:1e5, tr=rd.x>0.?(9.-ro.x)/rd.x:1e5;
  vec2 h=vec2(tr,WALL_R);
  if(tc<h.x)h=vec2(tc,CEIL);
  if(tx<h.x)h=vec2(tx,WALL_W);
  if(tz<h.x){h=vec2(tz,WALL_D);
    if(doorIn((ro+rd*tz).xy)>0.){float t2=(-DEEP-ro.z)/rd.z;h=vec2(t2,doorIn((ro+rd*t2).xy)>0.?NEXT_ROOM:JAMB);}}
  vec2 ax=leafAx(),hp=vec2(DX0-.03,.04),nn=vec2(-ax.y,ax.x); float tl=dot(hp-ro.xz,nn)/dot(rd.xz,nn);
  if(tl>0.&&tl<h.x){vec3 p=ro+rd*tl;float u=dot(p.xz-hp,ax);if(u>0.&&u<1.12&&p.y<DH-.03)h=vec2(tl,LEAF);}
  // the sand: march the height map
  float tm=.02,pv=0.,hp_=0.,tMax=h.y==WALL_W&&arch((ro+rd*h.x).zy)>0.?h.x-1.2/min(rd.x,-.05):h.x; if(rd.y>0.)tMax=min(tMax,(2.9-ro.y)/rd.y);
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
  if(k==SAND){if(arch(p.zy)<.02)p.x=max(p.x,.004); vec3 c=shadeSand(p,ro,d,id);return p.x<0.&&arch(p.zy)>.02?mix(c,vec3(1.15,.78,.50),smoothstep(0.,-.45,p.x)*.8):c;}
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
  vec3 acc=vec3(0.); float L=min(len,10.),st=L/14.;
  for(int i=0;i<14;i++){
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
  vec3 o=ro; float id=0.,j=h21(gl_FragCoord.xy+fract(tw*3.1)*61.);
  vec2 h=trace(o,rd); float first=h.x;
  if(h.y==NEXT_ROOM){o+=rd*h.x;o.z+=NEXT;o.x+=.55;id=1.;h=trace(o,rd);}      // through the door: the same room again
  vec3 col=shade(o,rd,h,id);
  if(id>0.)col=mix(col,vec3(.85,.14,.06),.16)*1.2;
  col+=dust(ro,rd,first,j);
  // the window blooms
  vec3 wd=normalize(WIN+vec3(0.,.1,0.)-ro); float b=max(dot(wd,rd),0.);
  col+=vec3(1.,.42,.22)*pow(b,26.)*.12+vec3(1.,.75,.5)*pow(b,140.)*.05;
  vec2 q=gl_FragCoord.xy/r-.5;
  col*=1.-.55*smoothstep(.25,1.0,length(q*vec2(1.15,1.05)));
  col=film(col*1.18);
  col+=(h21(gl_FragCoord.xy+fract(tw*7.)*91.)-.5)*.028;
  frag=vec4(col,1.);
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
  /* the height map needs a float render target; without one the room works the dunes out by itself (slower) */
  const HS = 512, baked = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  let hprog = null, fbo = null;
  if (baked) {
    hprog = link(heightFrag);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, HS, HS, 0, gl.RGBA, gl.HALF_FLOAT, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE0);
  }
  const prog = link(roomFrag.replace('precision highp float;', 'precision highp float;' + (baked ? '\n#define BAKED' : '')));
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
  let ur, ut, uw, um, uc, ul, uz, us, hr, ht, ready = false;
  const setup = () => {
    for (const p of [hprog, prog]) if (p && !gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(p) || gl.getShaderInfoLog(gl.getAttachedShaders(p)[1])); return; }
    if (hprog) { gl.useProgram(hprog); gl.uniform1i(gl.getUniformLocation(hprog, 'noiz'), 2); hr = gl.getUniformLocation(hprog, 'r'); ht = gl.getUniformLocation(hprog, 't'); }
    gl.useProgram(prog);
    const U = n => gl.getUniformLocation(prog, n);
    ur = U('r'); ut = U('t'); uw = U('tw'); um = U('m'); uc = U('cam'); ul = U('look'); uz = U('zoom'); us = U('shift');
    gl.uniform1i(U('trail'), 0); gl.uniform1i(U('hmap'), 1); gl.uniform1i(U('noiz'), 2);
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

  /* render scale: starts at MAX and steps down by itself if the GPU can't keep up */
  const MAX = 1, MIN = .4, PRE = /[?&]preview/.test(location.search) ? .5 : 1;
  let scale = MAX;
  const resize = () => { canvas.width = Math.max(2, canvas.clientWidth * scale * PRE); canvas.height = Math.max(2, canvas.clientHeight * scale * PRE); gl.viewport(0, 0, canvas.width, canvas.height); frameFor(canvas.width / canvas.height); };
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
  let last = 0, slow = 0, n = 0;
  const frame = now => {
    requestAnimationFrame(frame);
    if (!ready) {
      if (par && ![hprog, prog].every(p => !p || gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) return;
      setup(); if (!ready) return;
      canvas.style.opacity = 1; canvas.dataset.ready = '';
    }
    if (!visible) { last = 0; return; }
    const dt = last ? Math.min(.1, (now - last) / 1000) : .016;
    /* adapt: judge every 40 frames */
    if (last && canvas.time == null && !document.hidden) { slow += now - last; if (++n === 40) { const ms = slow / n; slow = n = 0; if (ms > 24 && scale > MIN) { scale = Math.max(MIN, scale * .84); resize(); } } }
    last = now;
    mx += (tx - mx) * .04; my += (ty - my) * .04;
    rate += ((canvas.rate || 1) - rate) * Math.min(1, dt * 2.5); clock += dt * rate; wind += dt * Math.sqrt(rate);
    heal(dt * Math.sqrt(rate));
    const T = canvas.time != null ? canvas.time : still ? 34 : clock;
    if (hprog) {
      gl.useProgram(hprog); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, HS, HS);
      gl.uniform2f(hr, HS, HS); gl.uniform1f(ht, T); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    }
    gl.useProgram(prog);
    gl.uniform2f(ur, canvas.width, canvas.height); gl.uniform1f(ut, T); gl.uniform1f(uw, canvas.time != null || still ? T : wind);
    gl.uniform2f(um, mx, my);
    gl.uniform3f(uc, ...cam); gl.uniform2f(ul, ...look); gl.uniform1f(uz, zoom); gl.uniform2f(us, ...shift);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  requestAnimationFrame(frame);
})();
