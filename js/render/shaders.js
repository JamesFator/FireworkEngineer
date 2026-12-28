// GLSL for the renderer. "Scene pixels" are low-res pixels with y pointing down.
const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

export const MAX_LIGHTS = 6;

const COMMON = `
float hash11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y);
}
float noise1(float x){ float i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(hash11(i), hash11(i+1.), f); }
float bayer2(ivec2 p){ p &= 1; return float((p.x ^ p.y)*2 + p.y)*.25; }
float bayer4(ivec2 p){ return bayer2(p>>1)*.25 + bayer2(p); }
float bayer8(ivec2 p){ return bayer4(p>>1)*.25 + bayer2(p); }
`;

// Lights are in scene pixels: uL = x, y, radius, intensity.
const LIGHTS = `
#define NL ${MAX_LIGHTS}
uniform vec4 uL[NL];
uniform vec3 uLc[NL];
vec3 lightAt(vec2 p){
  vec3 s = vec3(0);
  for (int i=0;i<NL;i++){
    if (uL[i].w <= 0.) continue;
    vec2 d = (p-uL[i].xy)/uL[i].z;
    s += uLc[i]*uL[i].w/(1.+dot(d,d));
  }
  return s;
}
// Same, but for a surface with normal n (scene px space, y down)
vec3 lightOn(vec2 p, vec2 n, float wrap){
  vec3 s = vec3(0);
  for (int i=0;i<NL;i++){
    if (uL[i].w <= 0.) continue;
    vec2 d = (uL[i].xy-p); float l = length(d)+.001; vec2 e = d/uL[i].z;
    s += uLc[i]*uL[i].w/(1.+dot(e,e))*max(0., dot(n,d/l)*(1.-wrap)+wrap);
  }
  return s;
}
`;

export const FULL_VS = HEAD + `
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0,1); }`;

// ------------------------------------------------------------------ material cells

// Per-cell look shared by the editor and the flight view.
// c = cell, f = position inside it, detail = 0..1 how much sub-cell texture is visible.
const CELL = `
uniform sampler2D uLut;
int grp(int m){ return m==0 ? 0 : (m==1||m==21) ? 1 : (m==5||m==6||m==7||m==8||(m>=16&&m<=20)) ? 2+m : 100+m; }
vec3 cellColor(int m, ivec2 c, vec2 f, int mU, int mD, int mL, int mR, float detail, float time){
  vec4 lut = texelFetch(uLut, ivec2(m,0), 0);
  vec3 col = lut.rgb;
  vec2 fc = vec2(c);
  float h = hash21(fc+.5);
  vec2 sub = floor(f*4.);                       // 4x4 pixels inside a cell
  float hs = hash21(fc*4.+sub+7.);
  int g = grp(m);
  bool eU = grp(mU)!=g, eD = grp(mD)!=g, eL = grp(mL)!=g, eR = grp(mR)!=g;
  float edge = 1.;
  if (m==1 || m==21){                           // cardboard: paper layers, fluted
    float flute = mod(fc.x+floor(fc.y*.5), 4.)<1. ? .93 : 1.;
    float ply = mix(1., sub.y==1. ? .90 : sub.y==3. ? 1.05 : 1., detail);
    col *= (.92+.14*h)*flute*ply;
    if (hs>.93) col *= mix(1., .86, detail);
    edge = 1.;
  } else if (m==12){                            // clay: grey-mauve with grit
    col *= .88+.2*h;
    col *= mix(1., hs>.86 ? 1.22 : hs<.16 ? .78 : 1., detail);
    if (h>.9) col *= .84;
  } else if (m==11){                            // filler: loose fluff
    col *= .8+.2*h; col *= mix(1., .86+.26*hs, detail); edge=.5;
  } else if (m==2){                             // black powder: coarse grains, odd glint
    col *= .72+.5*h; col *= mix(1., .62+.75*hs, detail);
    if (h>.93) col += vec3(.10,.11,.15);
    edge=.6;
  } else if (m==13){                            // rocket candy: swirled stripes
    float s = mod(fc.x+fc.y,6.);
    col = mix(col, vec3(.98,.86,.88), s<2. ? .55 : 0.); col *= s<3.&&s>=2. ? .86 : 1.;
    col *= .94+.1*h; col += mix(0., (sub.x<1.&&sub.y<1.) ? .10 : 0., detail); edge=.7;
  } else if (m==14){                            // flash powder: glitter
    float tw = step(.86, hash21(fc+floor(time*3.+h*9.)));
    col *= .66+.4*h; col *= mix(1., .8+.4*hs, detail); col += tw*vec3(.26,.28,.32); edge=.6;
  } else if (m==3 || m==15){                    // fuse: twisted cord
    float s = mod(fc.y*4.+sub.y + (fc.x*4.+sub.x), 8.);
    float sc = mod(fc.x+fc.y,2.);
    col *= mix(sc<1. ? 1.06 : .74, s<3. ? .62 : s<4. ? .85 : 1.12, detail);
    edge=.35;
  } else if (m==4){                             // igniter: always alight
    float fl = hash21(vec2(fc.x*3.+sub.x, fc.y*3.+sub.y+floor(time*12.)));
    col = mix(vec3(.95,.22,.04), vec3(1.,.82,.28), fl);
    return col;
  } else if (g>6 && g<100){                     // stars: small faceted gems
    vec2 q = f-.5;
    float facet = (q.x+q.y<0. ? 1.18 : .78) * (abs(q.x)+abs(q.y)<.26 ? 1.25 : 1.);
    if (abs(q.x)>.25 && abs(q.y)>.25) facet *= .72;
    col *= mix(.92+.16*h, facet, detail);
    float tw = sin(time*(1.2+h*1.6)+h*40.);
    col = col*1.06 + pow(max(tw,0.),14.)*(lut.rgb*.45+.22);
    if (m==20) col *= .80;
    if (m==18) col = mix(col, vec3(1.,.9,.5), hs>.86 ? .6*detail : 0.);
    edge=.5;
  }
  float lit = 1.;
  if (eU || eL) lit += .26*edge;
  if (eD || eR) lit -= .30*edge;
  // thin crisp bevel when a cell is big enough to show it
  if (detail>0. && ((eU&&sub.y<1.)||(eL&&sub.x<1.))) lit += .22*edge*detail;
  if (detail>0. && ((eD&&sub.y>2.)||(eR&&sub.x>2.))) lit -= .22*edge*detail;
  return col*lit;
}
`;

// ------------------------------------------------------------------ backdrop

export const BACKDROP_FS = HEAD + COMMON + LIGHTS + `
uniform vec2 uRes;       // scene px
uniform float uGround;   // px row of y=0
uniform float uOX;       // px column of x=0
uniform float uUpp;      // world units per px
uniform float uTime, uFlash, uShore;
out vec4 o;

float gAlt;  // how far the ground is below its resting place, in px

vec3 skyRamp(float t){
  const vec3 A=vec3(.330,.200,.330), B=vec3(.190,.150,.340), C=vec3(.092,.102,.270), D=vec3(.050,.060,.178), E=vec3(.030,.036,.112);
  t = clamp(t,0.,1.);
  if (t<.14) return mix(A,B,t/.14);
  if (t<.38) return mix(B,C,(t-.14)/.24);
  if (t<.75) return mix(C,D,(t-.38)/.37);
  return mix(D,E,(t-.75)/.25);
}

vec3 starLayer(vec2 p, float cell, float dens, float bright, float seed){
  vec2 c = floor(p/cell), q = p-c*cell;
  float h = hash21(c+seed);
  if (h>dens) return vec3(0);
  vec2 s = floor(vec2(hash21(c+seed+3.), hash21(c+seed+9.))*(cell-2.))+1.;
  vec2 d = abs(q-s);
  float tw = .62+.38*sin(uTime*(.6+2.2*hash21(c+seed+5.))+h*900.);
  float k = hash21(c+seed+13.);
  vec3 tint = k<.2 ? vec3(1.,.78,.62) : k<.45 ? vec3(.66,.78,1.) : vec3(.92,.94,1.);
  float v = d==vec2(0) ? 1. : (bright>.8 && k>.72 && d.x+d.y==1.) ? .30*tw : 0.;
  return tint*v*tw*bright*(.45+.55*hash21(c+seed+17.));
}

float ridge(float u, float s){ return noise1(u/90.+s)*.55 + noise1(u/37.+s*3.)*.28 + noise1(u/13.+s*7.)*.12 + noise1(u/5.+s)*.05; }

// Pine tops, u in layer units, returns height
float pines(float u, float s){
  float h = 0.;
  for (int k=-1;k<=1;k++){
    float i = floor(u/7.)+float(k);
    float r = hash11(i*1.7+s), c = (i+.5+(hash11(i+s*3.)-.5)*.7)*7.;
    float H = 9.+17.*r*r + 7.*noise1(i*.13+s);
    float d = abs(u-c), w = 2.2+H*.17;
    float y = H*(1.-d/w);
    // tiered branches
    y -= mod(floor(y),4.)*.55;
    h = max(h, y);
  }
  return h;
}

void main(){
  ivec2 ip = ivec2(int(gl_FragCoord.x), int(uRes.y)-1-int(gl_FragCoord.y));
  vec2 p = vec2(ip);
  float dith = bayer4(ip);
  float up = uGround-p.y;                          // px above the ground line
  float rest = uRes.y*.8;
  gAlt = max(0., uGround-rest);
  float climb = 120.*(1.-exp(-gAlt/260.));

  if (p.y >= uGround+uShore){ o = vec4(.03,.045,.10,1.); return; }   // water is done in the composite

  // --- sky
  float zoomDark = clamp(log2(uUpp*2.)*.06,0.,.3);
  float t = (up-climb*.15)/(uRes.y*1.12) + zoomDark*.6*smoothstep(0.,.7,up/uRes.y);
  t = floor(t*30.+dith)/30.;
  vec3 col = skyRamp(t);
  float hi = smoothstep(.15,1.1,up/uRes.y);
  // milky band, stronger the higher you are
  vec2 mp = p + vec2(uOX*.02, uGround*.03);
  float band = 1.-abs((mp.x*.42 - (uGround*.02+uRes.y*.62-mp.y))/90.);
  float neb = max(0.,band)*(.4+.6*vnoise(mp/34.))*vnoise(mp/11.+4.);
  neb = floor(neb*6.+dith)/6.;
  col += neb*hi*vec3(.120,.080,.200);
  vec2 sp = floor(p - vec2(uOX*.015,0.) + vec2(9000., -min(uGround,4e4)*.02+900.));
  float sd = hi*(.7+.5*smoothstep(0.,900.,gAlt));
  col += starLayer(sp, 7., .20*sd+neb*.25, .42, 1.)*smoothstep(.02,.4,up/uRes.y);
  col += starLayer(sp, 17., .30*sd+.05, .8, 41.)*smoothstep(.1,.4,up/uRes.y);
  col += starLayer(sp, 43., .40, 1.05, 77.)*smoothstep(.1,.35,up/uRes.y);

  // --- moon
  vec2 mc = floor(vec2(uRes.x*.80 + uOX*.004, uRes.y*.20+min(climb*.12,20.)));
  vec2 md = p-mc; float mr = length(md);
  float R = 13.;
  if (mr<R){
    float cr = 1.;
    cr -= step(length(md-vec2(-4,-3)),3.2)*.13 + step(length(md-vec2(3,4)),4.2)*.10 + step(length(md-vec2(5,-5)),1.9)*.12 + step(length(md-vec2(-5,5)),1.6)*.11;
    float sh = dot(md, normalize(vec2(-1.,-.55)))/R;    // lit from upper left
    float q = floor((sh*.5+.5)*4.+dith)/4.;
    col = mix(vec3(.42,.42,.60), vec3(1.,.96,.84), clamp(q*1.25,0.,1.))*cr;
  } else {
    float halo = floor(8.*exp(-(mr-R)/17.)+dith)/8.;
    col += halo*vec3(.12,.12,.17);
  }

  vec3 L = lightAt(p);
  // burst light scattering in the air, in dithered steps
  vec3 air = L*L*.034 + L*.034;
  col += floor(air*28.+dith)/28.;

  // --- clouds: stretched, stepped, lit from the burst
  float cz = pow(uUpp*2., -.22);
  vec2 cp = vec2(p.x-uOX*.12+uTime*.9, p.y-uRes.y*.36-gAlt*.35)/cz;
  float row = floor(cp.y/3.);
  vec2 cq = vec2(floor(cp.x/2.)*2., row*3.);
  float cn = vnoise(cq/vec2(74.,17.)+31.)*.58 + vnoise(cq/vec2(25.,8.)+7.)*.30 + vnoise(cq/vec2(8.,4.))*.12;
  float cov = smoothstep(.62,.78,cn + .05*sin(cp.y/40.)) * smoothstep(.12,.3,up/uRes.y);
  if (cov>0.){
    float a = floor(cov*4.+dith)/4.;
    float above = vnoise((cq-vec2(0,3))/vec2(74.,17.)+31.)*.58 + vnoise((cq-vec2(0,3))/vec2(25.,8.)+7.)*.30 + vnoise((cq-vec2(0,3))/vec2(8.,4.))*.12;
    float rim = smoothstep(.0,.03,cn-above);
    vec3 cc = mix(vec3(.105,.105,.235), vec3(.20,.20,.36), rim);
    cc += L*vec3(.34)*(.55+.6*rim);
    col = mix(col, cc, a*.62);
  }

  // --- land. Layers slide by their own amount; they fill downwards so nothing gaps.
  float mist;
  // far mountains
  float z1 = pow(uUpp*2., -.10);
  float u1 = (p.x-uRes.x*.5-(uOX-uRes.x*.5)*.05)/z1 + 5000.;
  float h1 = floor((34.+58.*ridge(u1,3.))*z1);
  float y1 = up;
  if (y1<h1){
    float hl = (34.+58.*ridge(u1-7.,3.))*z1, hr = (34.+58.*ridge(u1+7.,3.))*z1;
    vec2 n = normalize(vec2(hl-hr, -12.));
    float d = (h1-y1);
    // rock faces: folded diagonals that run down from the ridge
    float fold = noise1((u1+d*.55)/11.+4.)*.6+noise1((u1-d*.8)/19.+9.)*.4;
    float fs = floor(smoothstep(.36,.64,fold)*2.+dith*.8)/2.;
    col = mix(vec3(.105,.105,.240), vec3(.160,.146,.305), fs);
    if (d<fs*7.-2. && h1>58.*z1) col = vec3(.30,.29,.46);       // snow on the high ridges
    mist = floor(clamp(1.-y1/(h1*.8),0.,1.)*6.+dith)/6.;
    col = mix(col, vec3(.27,.185,.335), mist*.60);
    col += lightOn(p,n,.35)*vec3(.27,.26,.32)*(d<2.?1.8:1.);
  }
  // near hills
  float z2 = pow(uUpp*2., -.17);
  float u2 = (p.x-uRes.x*.5-(uOX-uRes.x*.5)*.12)/z2 + 9000.;
  float h2 = floor((12.+44.*(noise1(u2/120.+1.)*.7+noise1(u2/41.+5.)*.24+noise1(u2/9.)*.06))*z2);
  if (up<h2){
    float n2 = noise1((u2+3.)/120.+1.)-noise1((u2-3.)/120.+1.);
    vec2 n = normalize(vec2(-n2*22., -1.));
    col = vec3(.070,.072,.170);
    float tex = hash21(floor(vec2(u2/2.,up/2.)));
    col += tex>.8 ? .014 : 0.;
    mist = floor(clamp(1.-up/(h2*.9+1.),0.,1.)*5.+dith)/5.;
    col = mix(col, vec3(.215,.140,.270), mist*.55);
    col += lightOn(p,n,.35)*vec3(.27,.28,.30)*(h2-up<2.?1.9:1.);
  }
  // town: every building keeps whole-pixel windows at any zoom
  float z3 = pow(uUpp*2., -.24);
  float ox3 = floor(uRes.x*.5+(uOX-uRes.x*.5)*.22);
  for (int rowI=0; rowI<2; rowI++){
    float fr = float(rowI), pitch = 17.-4.*fr;
    float ci = floor((p.x-ox3)/(pitch*z3));
    for (int k=1;k>=-1;k--){
      float i = ci+float(k), s = i+fr*517.;
      float dens = noise1(i*.11+fr*8.+2.);
      float r = hash11(s*2.13+4.);
      if (r>.35+dens*.9) continue;
      float x0 = ox3+floor((i+.35*hash11(s+9.))*pitch*z3);
      float w = max(4., floor((9.+9.*hash11(s+21.))*z3));
      if (p.x<x0 || p.x>=x0+w) continue;
      float tall = pow(dens,2.2);
      float H = floor((9.+(16.+42.*tall)*hash11(s+33.)*(fr<.5?1.:.55)+6.*dens)*z3)+2.;
      float lx = p.x-x0;
      float style = hash11(s+51.);
      float roof = 0.;
      if (style<.38) roof = max(0., floor(min(lx,w-1.-lx)*.8));            // gabled
      else if (style<.55) roof = (lx>1.&&lx<w-2.) ? 2. : 0.;               // stepped
      float ant = (style>.82 && tall>.12 && lx==floor(w*.5)) ? floor(9.*z3)+2. : 0.;
      if (up >= H+roof+ant) continue;
      if (up>=H+roof){                                                    // antenna and its lamp
        col = vec3(.09,.09,.18);
        if (up>=H+roof+ant-1. && fract(uTime*.5+r*7.)<.5) col = vec3(1.,.16,.14);
        continue;
      }
      vec3 wall = mix(vec3(.052,.052,.125), vec3(.080,.070,.155), hash11(s+61.));
      if (fr<.5) wall = wall*1.35+vec3(.010,.006,.020);
      wall *= lx<1. ? 1.3 : lx>=w-1. ? .75 : 1.;
      vec3 bl = L*vec3(.24,.24,.27)*(up>H+roof-2.?1.7:1.);
      col = wall+bl;
      float wy = H-up, wi = floor((lx-1.)/2.), wj = floor(wy/3.);
      if (up<H-1. && up>2. && lx>=1. && lx<w-1. && mod(lx-1.,2.)<1. && mod(wy,3.)<(style>.7?2.:1.)){
        float wh = hash21(vec2(s*7.+wi, wj));
        float on = step(.52, wh)*step(.02, fract(hash11(wh*917.)+uTime*.004));
        vec3 wc = wh>.93 ? vec3(.60,.86,1.) : wh>.72 ? vec3(1.,.76,.36) : vec3(.94,.55,.24);
        col = mix(col, wc*(.62+.4*hash11(wh*77.)), on);
      }
    }
  }
  // far tree line, then the near one in front of the town
  float z4 = pow(uUpp*2., -.30);
  float u4 = (p.x-uRes.x*.5-(uOX-uRes.x*.5)*.36)/z4+7000.;
  float gap = smoothstep(.36,.66,noise1(u4/85.+2.));
  float h4 = floor((pines(u4,11.)*(.30+.62*gap)+2.)*z4);
  if (up<h4){
    float side = pines(u4-1.5,11.)-pines(u4+1.5,11.);
    vec2 n = normalize(vec2(side*.4,-1.));
    col = vec3(.034,.052,.105) + (side<-.5?vec3(.012,.016,.028):vec3(0));
    col += lightOn(p,n,.25)*vec3(.20,.28,.24)*(h4-up<2.?1.8:1.);
  }
  float z5 = pow(uUpp*2., -.42);
  float u5 = (p.x-uRes.x*.5-(uOX-uRes.x*.5)*.62)/z5+3000.;
  // leave a clearing around the pad
  float clear = smoothstep(55.,210.,abs((p.x-uOX)/z5));
  float g5 = smoothstep(.40,.60,noise1(u5/70.+9.))*clear;
  float h5 = floor((pines(u5*.8,27.)*1.45*g5+1.5)*z5);
  if (up<h5){
    float side = pines(u5*.8-1.5,27.)-pines(u5*.8+1.5,27.);
    vec2 n = normalize(vec2(side*.4,-1.));
    col = vec3(.018,.032,.066)+(side<-.5?vec3(.008,.013,.02):vec3(0));
    col += lightOn(p,n,.2)*vec3(.18,.29,.20)*(h5-up<2.?2.:1.);
  }

  // --- shore: grass blades over earth
  float gx = p.x-uOX;
  float blade = floor(hash11(gx+400.)*2.6 + (hash11(floor(gx/9.)+60.)>.72 ? 1.5*hash11(gx*3.) : 0.));
  if (uUpp>2.5) blade = min(blade,1.);
  if (up<=blade){
    float d = -up;
    vec3 a;
    float hh = hash21(vec2(gx,d+3.));
    if (d<1.) a = hh>.5 ? vec3(.115,.235,.165) : vec3(.085,.180,.140);
    else if (d<2.) a = vec3(.060,.125,.110);
    else a = hh>.88 ? vec3(.16,.135,.185) : hh>.4 ? vec3(.092,.074,.120) : vec3(.076,.060,.104);
    if (d>=uShore-1.) a = vec3(.050,.048,.088);
    float top = d<1. ? 1. : .55;
    vec3 GL = lightOn(p, vec2(0,-1), .25);
    col = a + (a*3.4+.06)*GL*top;
  }
  col += uFlash*vec3(.05,.05,.06);
  o = vec4(col,1.);
}`;

// ------------------------------------------------------------------ bodies

export const BODY_VS = HEAD + `
uniform vec2 uRes, uOrigin, uSize, uCom;  // origin = CoM in scene px
uniform vec2 uRot;                        // cos, sin
uniform float uPpc;                       // scene px per cell (after minimum size)
out vec2 vL;
void main(){
  vec2 q = vec2(gl_VertexID&1, gl_VertexID>>1);
  vec2 pad = vec2(1.5/uPpc+1.);
  vL = mix(-pad, uSize+pad, q);
  vec2 d = (vL-uCom)*uPpc;
  vec2 s = uOrigin + vec2(uRot.x*d.x-uRot.y*d.y, uRot.y*d.x+uRot.x*d.y);
  gl_Position = vec4(s.x/uRes.x*2.-1., 1.-s.y/uRes.y*2., 0, 1);
}`;

export const BODY_FS = HEAD + COMMON + LIGHTS + CELL + `
uniform highp usampler2D uMat, uGlow;
uniform vec2 uRes, uSize, uRot;
uniform float uPpc, uTime, uEmit;
in vec2 vL; out vec4 o;
int M(ivec2 c){ return any(lessThan(c,ivec2(0)))||any(greaterThanEqual(c,ivec2(uSize))) ? 0 : int(texelFetch(uMat,c,0).r); }
vec3 heat(float g){
  return g<.45 ? mix(vec3(.30,.03,.01), vec3(1.,.30,.05), g/.45)
       : g<.8 ? mix(vec3(1.,.30,.05), vec3(1.,.72,.22), (g-.45)/.35)
       : mix(vec3(1.,.72,.22), vec3(1.,.97,.82), (g-.8)/.2);
}
void main(){
  float upc = 1./uPpc;                                   // cells per scene px
  int n = int(clamp(ceil(upc),1.,5.));
  float detail = clamp((uPpc-2.)*.5,0.,1.);
  vec2 dx = vec2(uRot.x,-uRot.y)*upc, dy = vec2(uRot.y,uRot.x)*upc;  // screen axes in cell space
  vec3 acc = vec3(0), em = vec3(0); float cov = 0., ecov = 0.;
  vec2 edge = vec2(0);
  for (int j=0;j<n;j++) for (int i=0;i<n;i++){
    vec2 q = vL + dx*((float(i)+.5)/float(n)-.5) + dy*((float(j)+.5)/float(n)-.5);
    ivec2 c = ivec2(floor(q));
    if (any(lessThan(c,ivec2(0)))||any(greaterThanEqual(c,ivec2(uSize)))) continue;
    int m = int(texelFetch(uMat,c,0).r);
    float g = float(texelFetch(uGlow,c,0).r)/255.;
    if (m!=0){
      int u=M(c-ivec2(0,1)), d=M(c+ivec2(0,1)), l=M(c-ivec2(1,0)), r=M(c+ivec2(1,0));
      vec3 k = cellColor(m,c,fract(q),u,d,l,r,detail,uTime);
      bool st = grp(m)>6 && grp(m)<100;
      acc += k; cov += 1.;
      if (m==4) { em += k*1.1; ecov += 1.; }
      else if (st) em += k*.10;
      if (u==0) edge.y -= 1.; if (d==0) edge.y += 1.; if (l==0) edge.x -= 1.; if (r==0) edge.x += 1.;
    }
    if (g>.02){
      // flame in empty cells licks about, embers in solid ones pulse
      float fl = m==0 ? .72+.28*hash21(vec2(c)+floor(uTime*24.)*7.) : .85+.15*hash21(vec2(c)+floor(uTime*12.));
      float gg = clamp(g*fl,0.,1.);
      em += heat(gg)*(m==0 ? .55+gg*1.15 : gg*1.35);
      ecov += m==0 ? smoothstep(.04,.25,g) : g;
    }
  }
  float N = float(n*n);
  if (uEmit>.5){
    if (ecov<=0. && dot(em,em)<=0.) discard;
    o = vec4(em/N*.75, 1.); return;
  }
  float a = cov/N;
  if (a<.30 && ecov/N<.25) discard;
  vec3 col = vec3(.02);
  if (cov>0.){
    col = acc/cov;
    vec2 p = vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
    vec2 en = edge.x*uRot + edge.y*vec2(-uRot.y,uRot.x);
    vec2 nn = dot(en,en)>0. ? normalize(en) : vec2(0,0);
    vec3 moon = vec3(.70,.72,.86)*(.94+.16*max(0.,dot(nn,normalize(vec2(.6,-.8)))));
    vec3 Lg = dot(nn,nn)>0. ? lightOn(p,nn,.45) : lightAt(p)*.45;
    col = col*(moon + Lg*.75) + Lg*.03;
  } else col = vec3(.10,.03,.02);
  col = mix(col, em/max(cov,1.), clamp(ecov/N,0.,1.)*.85);
  o = vec4(col,1.);
}`;

// ------------------------------------------------------------------ exhaust

// One instance per thrust: aP = nozzle px, dir; aQ = length, half width, power, seed
export const PLUME_VS = HEAD + `
layout(location=0) in vec4 aP;
layout(location=1) in vec4 aQ;
uniform vec2 uRes;
flat out vec4 vP; flat out vec4 vQ;
void main(){
  vec2 q = vec2(gl_VertexID&1, gl_VertexID>>1);
  vec2 n = vec2(-aP.w,aP.z);
  vec2 s = aP.xy + aP.zw*mix(-3., aQ.x+4., q.x) + n*mix(-1.,1.,q.y)*(aQ.y*2.6+3.);
  vP=aP; vQ=aQ;
  gl_Position = vec4(s.x/uRes.x*2.-1., 1.-s.y/uRes.y*2., 0, 1);
}`;

export const PLUME_FS = HEAD + COMMON + `
uniform vec2 uRes; uniform float uTime, uGround;
flat in vec4 vP; flat in vec4 vQ; out vec4 o;
void main(){
  vec2 p = vec2(floor(gl_FragCoord.x), uRes.y-1.-floor(gl_FragCoord.y))+.5;
  vec2 d = p-vP.xy;
  float a = dot(d,vP.zw), b = dot(d,vec2(-vP.w,vP.z));
  float fr = floor(uTime*26.);
  float len = vQ.x*(.80+.30*hash11(fr+vQ.w*31.));
  float t = a/len;
  if (t<-.05 || t>1. || p.y>uGround+1.) discard;
  float wob = (vnoise(vec2(a*.16-uTime*26., vQ.w*9.+fr*.2))-.5)*2.;
  float tongue = vnoise(vec2(a*.30-uTime*40., b*.55+vQ.w*17.));
  // bulges just behind the nozzle, then narrows into ragged tongues
  float w = vQ.y*(1.+1.0*smoothstep(0.,.22,t))*pow(max(0.,1.-t),.62)+.35;
  w *= 1.+1.7*vP.w*smoothstep(12.,0.,uGround-p.y)*step(4.,a);      // fans out along the ground
  float r = abs(b+wob*t*vQ.y*.9)/w;
  float v = (1.-r)*(1.15-t*.75) + (tongue-.5)*(.35+t*.75);
  if (v<.10) discard;
  vec3 c = v>.80 ? vec3(1.9,1.75,1.35) : v>.55 ? vec3(1.7,1.12,.40) : v>.30 ? vec3(1.35,.56,.11) : vec3(.62,.15,.04);
  o = vec4(c*(.55+.55*vQ.z),1.);
}`;

// ------------------------------------------------------------------ particles
// All particles share one draw per layer; the vertex shader throws away other kinds.

export const PARTICLE_VS = HEAD + COMMON + LIGHTS + `
layout(location=0) in float aX; layout(location=1) in float aY;
layout(location=2) in float aPx; layout(location=3) in float aPy;
layout(location=4) in float aVx; layout(location=5) in float aVy;
layout(location=6) in float aLife; layout(location=7) in float aMax;
layout(location=8) in float aSize; layout(location=9) in float aAng;
layout(location=10) in float aR; layout(location=11) in float aG; layout(location=12) in float aB;
layout(location=13) in uint aKind; layout(location=14) in uint aFx;
uniform vec2 uRes, uO;       // uO = scene px of world 0,0
uniform float uUpp, uAlpha, uTime, uTick, uMaxPt;
uniform float uTrail;        // trails dim a little when there are very many
uniform int uPass;           // 0 smoke, 1 debris, 2 light
flat out vec3 vC; flat out vec4 vA; flat out vec2 vD; flat out int vK; 
void cull(){ gl_Position = vec4(3,3,3,1); gl_PointSize = 1.; }
void main(){
  int k = int(aKind);
  int pass = k==4 ? 0 : k==2 ? 1 : 2;
  vC=vec3(0); vA=vec4(0); vD=vec2(0); vK=k;
  if (pass!=uPass){ cull(); return; }
  vec2 w = mix(vec2(aPx,aPy), vec2(aX,aY), uAlpha);
  vec2 s = w/uUpp+uO;
  float mx = max(aMax,1.), life = max(aLife-uAlpha,0.);
  float t = clamp(life/mx,0.,1.), age = mx-life;
  float sd = hash21(vec2(aMax*7.13+aSize*3.7, aR+aG*2.+aB*3.+aSize*91.));
  vec3 c = vec3(aR,aG,aB);
  float pt = 1.;
  if (k==0){                                                   // star
    float heat = exp(-age/9.);
    float last = smoothstep(0.,.30,t);
    float br = .30+.95*last+.9*heat;
    float fr = floor(uTick/2.);
    if (t<.24) br *= hash21(vec2(fr,sd*511.))>.42 ? 1.45 : .22;     // dying flicker
    if (aFx==3u){                                                  // strobe
      float ph = fract(uTick/(15.+9.*sd)+sd*7.);
      br = age<6. ? br : ph<.20 ? 2.3 : .10;
    }
    if (aFx==2u) br *= .92;
    float wh = clamp(heat*.9,0.,.92);
    c = mix(c*c*.6+c*.5, vec3(1.), wh);
    vec2 v = vec2(aVx,aVy)/uUpp;
    float sp = length(v);
    float len = min(sp*(aFx==2u?7.:5.), 15.)*(.35+.65*last);
    vD = sp>.001 ? v/sp : vec2(0);
    float head = clamp(floor(aSize/uUpp*.8+.6),1.,4.);
    if (uUpp<2.6 && head<2.) head = 2.;
    vA = vec4(br, head, len, wh);
    pt = 2.*ceil(len+head)+1.;
    s = floor(s)+.5;
  } else if (k==1){                                            // trail glitter
    float tw = hash21(vec2(floor(uTick/3.+sd*3.),sd*917.));
    float br = (.16+.95*t*t)*(tw>.80?2.0:tw>.35?.85:.35);
    vec3 cool = vec3(max(c.r,.55)*.75, c.g*.30+.05, c.b*.18);
    c = mix(cool, c, smoothstep(.10,.65,t))*br*.72*uTrail;
    pt = uUpp<.42 ? 2. : 1.;
    s = floor(s)+.5;
    if (br<.05){ cull(); return; }
  } else if (k==3){                                            // ember
    float tw = .55+.65*hash21(vec2(floor(uTick/2.),sd*313.));
    c = mix(vec3(.75,.13,.03), mix(c,vec3(1.,.86,.5),.55), smoothstep(.15,.85,t))*tw*(.25+1.1*t);
    pt = clamp(floor(aSize/uUpp+.4),1.,2.);
    s = floor(s)+.5;
  } else if (k==5){                                            // flash
    float r = clamp(aSize/uUpp*(.95-.3*t),2.,uMaxPt*.5-1.);
    vA = vec4(t,r,sd,0); pt = 2.*ceil(r)+1.; s = floor(s)+.5;
  } else if (k==2){                                            // debris
    float r = clamp(aSize/uUpp,1.,9.);
    float a = aAng;
    vA = vec4(cos(a),sin(a),r,sd); pt = max(1.,ceil(r*1.3));
    c = c*(.75+.4*sd)*(vec3(.62,.64,.78)+lightAt(s)*.8);
    c = mix(c, vec3(1.,.36,.08), clamp(1.-age/16.,0.,1.)*.55);        // still hot from the blast
    if (t<.12 && bayer4(ivec2(s))>t/.12){ cull(); return; }
  } else {                                                     // smoke
    float r = clamp(aSize/uUpp,1.,uMaxPt*.5-1.);
    float a = min(t*1.7,1.)*min(1.,age/4.+.35);
    vec3 L = lightAt(s);
    c = c*vec3(.46,.48,.66) + L*(.16+c*.42);
    c += vec3(1.,.42,.12)*exp(-age/6.)*.55;                      // fresh exhaust smoke glows
    // direction to the strongest light, for a lit side
    float best=0.; vec2 dir=vec2(.4,-.9);
    for (int i=0;i<NL;i++){ vec2 e=(uL[i].xy-s); float q=uL[i].w/(1.+dot(e,e)/(uL[i].z*uL[i].z)); if(q>best){best=q; dir=e/(length(e)+.01);} }
    vD = dir; vA = vec4(a, r, sd, 0.);
    pt = 2.*ceil(r)+1.; s = floor(s)+.5;
  }
  vC = c;
  gl_PointSize = min(pt,uMaxPt);
  gl_Position = vec4(s.x/uRes.x*2.-1., 1.-s.y/uRes.y*2., 0, 1);
}`;

export const PARTICLE_FS = HEAD + COMMON + `
flat in vec3 vC; flat in vec4 vA; flat in vec2 vD; flat in int vK; 
uniform vec2 uRes; uniform float uSmoke;
out vec4 o;
void main(){
  if (vK==1 || vK==3){ o = vec4(vC,1.); return; }
  ivec2 ip = ivec2(int(gl_FragCoord.x), int(uRes.y)-1-int(gl_FragCoord.y));
  if (vK==0){
    float h = vA.y, len = vA.z, n = 2.*ceil(len+h)+1.;
    vec2 q = floor(gl_PointCoord*n)-floor(n*.5);
    // head: 1px, 2px block, or plus with a hot centre
    bool in1 = h<2. ? q==vec2(0) : h<3. ? (q.x>=0.&&q.x<2.&&q.y>=0.&&q.y<2.) : (h<4. ? abs(q.x)+abs(q.y)<=1. : abs(q.x)+abs(q.y)<=2.);
    if (in1){
      bool core = q==vec2(0) || h<3.;
      o = vec4(mix(vC,vec3(1.),core?.10+.45*vA.w:.0)*vA.x*(core?1.30:.85),1.); return;
    }
    float a = -dot(q,vD), b = abs(dot(q,vec2(-vD.y,vD.x)));
    if (a<=0. || a>len || b>.55) discard;
    float f = 1.-a/len;
    o = vec4(vC*vA.x*f*f*.62,1.); return;
  }
  if (vK==5){
    float n = 2.*ceil(vA.y)+1.;
    vec2 q = floor(gl_PointCoord*n)-floor(n*.5);
    float d = length(q)/vA.y;
    float ang = atan(q.y,q.x);
    d *= 1.+.22*(noise1(ang*3.+vA.z*50.+20.)-.3);
    float v = (1.-d)*vA.x*(1.-.35*d)*1.7;
    v = floor(v*5.+bayer4(ip))/5.;
    if (v<=0.) discard;
    o = vec4(mix(vC*vC, vec3(1.), clamp(v*v*.75,0.,1.))*v*1.1,1.); return;
  }
  if (vK==2){
    if (vA.z<1.6){ o = vec4(vC,1.); return; }
    vec2 q = (gl_PointCoord-.5)*ceil(vA.z*1.3);
    vec2 r = vec2(vA.x*q.x+vA.y*q.y, -vA.y*q.x+vA.x*q.y);
    if (abs(r.x)>vA.z*.5 || abs(r.y)>vA.z*(.22+.2*vA.w)+.2) discard;
    o = vec4(vC*(r.y<0.?1.2:.72),1.); return;
  }
  // smoke: a lumpy disc stippled at the rim, lit on one side
  float n = 2.*ceil(vA.y)+1.;
  vec2 q = (floor(gl_PointCoord*n)-floor(n*.5))/vA.y;
  float d = length(q) + (vnoise(q*2.2+vA.z*60.)-.5)*.55;
  float cov = clamp((1.-d)*1.5,0.,1.);
  float a = cov*vA.x;
  float dth = bayer4(ip+ivec2(int(vA.z*4.),int(vA.z*16.)&3));
  a = floor(a*4.+dth)/4.;
  if (a<=0.) discard;
  float lit = floor((.80+.42*dot(q,vD))*4.+dth)/4.;
  o = vec4(vC*lit, a*uSmoke);
}`;

// ------------------------------------------------------------------ pad parts: flat rects

export const RECT_VS = HEAD + `
layout(location=0) in vec4 aR;     // x0,y0,x1,y1 scene px
layout(location=1) in vec4 aC;     // rgb, a = emissive
uniform vec2 uRes; flat out vec4 vC; flat out vec4 vR;
void main(){
  vec2 q = vec2(gl_VertexID&1, gl_VertexID>>1);
  vec2 s = mix(aR.xy,aR.zw,q); vC=aC; vR=aR;
  gl_Position = vec4(s.x/uRes.x*2.-1., 1.-s.y/uRes.y*2., 0, 1);
}`;
export const RECT_FS = HEAD + LIGHTS + `
flat in vec4 vC; flat in vec4 vR; uniform vec2 uRes; out vec4 o;
void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  vec3 c = vC.rgb;
  if (vC.a<.5){
    float lit = 1.;
    if (p.x-vR.x<1.) lit = 1.22; else if (vR.z-p.x<1. && vR.z-vR.x>2.) lit = .74;
    if (p.y-vR.y<1.) lit = 1.25;
    c = c*lit*(vec3(.72,.74,.92)+lightAt(p)*.8);
  } else c *= 1.3;
  o = vec4(c,1.);
}`;

// ------------------------------------------------------------------ post

export const DOWN_FS = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uKnee; out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy*uTexel*2.;
  vec3 c = vec3(0);
  c += texture(uTex,uv+uTexel*vec2(-1,-1)).rgb + texture(uTex,uv+uTexel*vec2(1,-1)).rgb;
  c += texture(uTex,uv+uTexel*vec2(-1,1)).rgb + texture(uTex,uv+uTexel*vec2(1,1)).rgb;
  c *= .25;
  if (uKnee>0.){ float m = max(c.r,max(c.g,c.b)); c *= smoothstep(0.,uKnee,m); c = min(c, vec3(6.)); }
  o = vec4(c,1.);
}`;
export const UP_FS = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; uniform vec2 uOutTexel; uniform float uGain; out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy*uOutTexel; vec2 t = uTexel;
  vec3 c = texture(uTex,uv).rgb*4.;
  c += (texture(uTex,uv+vec2(t.x,0)).rgb+texture(uTex,uv-vec2(t.x,0)).rgb+texture(uTex,uv+vec2(0,t.y)).rgb+texture(uTex,uv-vec2(0,t.y)).rgb)*2.;
  c += texture(uTex,uv+t).rgb+texture(uTex,uv-t).rgb+texture(uTex,uv+vec2(t.x,-t.y)).rgb+texture(uTex,uv+vec2(-t.x,t.y)).rgb;
  o = vec4(c/16.*uGain,1.);
}`;

export const COMPOSITE_FS = HEAD + COMMON + LIGHTS + `
uniform sampler2D uScene, uLight, uBloom;
uniform vec2 uRes; uniform float uGround, uShore, uTime, uLightScale, uUpp, uOX;
out vec4 o;
vec3 sceneAt(ivec2 ip){
  ivec2 t = ivec2(clamp(ip.x,0,int(uRes.x)-1), int(uRes.y)-1-clamp(ip.y,0,int(uRes.y)-1));
  vec3 l = texelFetch(uLight,t,0).rgb/uLightScale;
  vec3 b = texture(uBloom,(vec2(t)+.5)/uRes).rgb/uLightScale;
  return texelFetch(uScene,t,0).rgb + l + b*.62;
}
// Compress by the brightest channel so colours stay coloured; only real cores go white.
vec3 tone(vec3 c){
  float m = max(c.r,max(c.g,c.b));
  if (m<.6) return c;
  float k = .6+.4*(1.-exp(-(m-.6)/.55));
  vec3 q = c/m*k;
  return mix(q, vec3(k), smoothstep(2.2,8.,m)*.72);
}
void main(){
  ivec2 ip = ivec2(int(gl_FragCoord.x), int(uRes.y)-1-int(gl_FragCoord.y));
  vec2 p = vec2(ip);
  float wy = uGround+uShore, d = p.y-wy;
  vec3 col;
  if (d<0.) col = sceneAt(ip);
  else {
    // Foreshortened mirror: deeper rows look further up the sky.
    float span = max(uRes.y-wy, 24.);
    float k = 1.15+1.5*d/span;
    float t = uTime;
    float wx = p.x-uOX;
    float n = vnoise(vec2(wx/(9.+d*.35), d*.75-t*1.3))-.5;
    float n2 = vnoise(vec2(wx/(22.+d*.6)+9., d*.42+t*.7))-.5;
    float amp = 1.+d*.075;
    int sx = int(floor(p.x + (n*1.7+n2*1.6)*amp+.5));
    float sy = wy-1.-floor(d*k + n2*amp*1.4);
    float vis = smoothstep(0.,14.,sy);
    vec3 r = sceneAt(ivec2(sx,int(max(sy,0.))));
    float fade = mix(.90,.52,clamp(d/span,0.,1.));
    col = mix(vec3(.030,.042,.105), r, vis)*fade*vec3(.80,.90,1.08) + vec3(.010,.018,.045);
    // crests
    float cr = vnoise(vec2(wx/(6.+d*.30)+t*.35, d*.85-t*.9));
    float crest = step(.80,cr);
    vec3 L = lightAt(vec2(p.x, wy-6.));
    col += crest*(vec3(.030,.038,.075)+L*.055);
    // broken glitter path under each light
    for (int i=0;i<NL;i++){
      if (uL[i].w<=0.) continue;
      float dx = (p.x-uL[i].x)/(5.+d*.55+uL[i].z*.10);
      float hgt = max(0.,(wy-uL[i].y)/uRes.y);
      float g = exp(-dx*dx)*uL[i].w/(1.+hgt*1.6);
      float sp = step(1.-min(.55,g*.42), vnoise(vec2(wx/(3.+d*.10)+t*.8, d*1.3-t*2.1)));
      col += uLc[i]*sp*min(g,1.6)*.50;
    }
    if (d<1.) col = col*.6+vec3(.10,.12,.18)+L*.10;      // foam line
  }
  // gentle vignette, then deliberate banding
  vec2 q = p/uRes-.5; col *= 1.-dot(q,q)*.34;
  col = tone(max(col,0.));
  const float LV = 36.;
  col = sqrt(col);                                   // finer steps in the dark
  col = floor(col*LV + bayer4(ip)*.86+.07)/LV;
  col *= col;
  o = vec4(col,1.);
}`;

export const BLIT_FS = HEAD + `
uniform sampler2D uTex; uniform float uScale; uniform vec2 uDev, uRes; out vec4 o;
void main(){
  ivec2 p = ivec2(floor(vec2(gl_FragCoord.x, uDev.y-gl_FragCoord.y)/uScale));
  o = vec4(texelFetch(uTex, ivec2(p.x, int(uRes.y)-1-p.y), 0).rgb, 1.);
}`;

// ------------------------------------------------------------------ editor

export const DESIGN_FS = HEAD + COMMON + CELL + `
uniform highp usampler2D uGrid;
uniform vec2 uDev, uCam, uDim;   // device px, view centre, grid size
uniform float uPpc, uTime, uDpr; // device px per cell
out vec4 o;
int M(ivec2 c){ return any(lessThan(c,ivec2(0)))||any(greaterThanEqual(c,ivec2(uDim))) ? 0 : int(texelFetch(uGrid,c,0).r); }
// 1 on a device-pixel line of width w around multiples of step
float line(float g, float step_, float w){ float d = abs(g-floor(g/step_+.5)*step_)*uPpc; return 1.-smoothstep(w*.5-.25,w*.5+.35,d); }
void main(){
  vec2 p = vec2(gl_FragCoord.x, uDev.y-gl_FragCoord.y);
  vec2 g = uCam + (p-uDev*.5)/uPpc;
  ivec2 c = ivec2(floor(g));
  vec2 f = fract(g);
  bool inside = all(greaterThanEqual(g,vec2(0)))&&all(lessThan(g,uDim));
  vec2 q = p/uDev-.5;
  float vig = 1.-dot(q,q)*.6;
  vec2 bp = floor(p/(3.*uDpr));                           // chunky pixels for the backdrop
  float dth = bayer4(ivec2(bp));
  float glow = exp(-dot(q*vec2(1.25,1.),q*vec2(1.25,1.))*3.2);
  glow = floor(glow*14.+dth)/14.;
  vec3 col;
  if (inside){
    col = mix(vec3(.040,.062,.135), vec3(.066,.104,.215), glow);
    col += (hash21(bp)-.5)*.007;
    float w = max(1.,uDpr);
    float fine = max(line(g.x,1.,w),line(g.y,1.,w))*smoothstep(4.*uDpr,8.*uDpr,uPpc);
    float mid = max(line(g.x,10.,w),line(g.y,10.,w));
    float big = max(line(g.x,50.,w*1.0),line(g.y,50.,w*1.0));
    col = mix(col, vec3(.120,.185,.345), fine*.34);
    col = mix(col, vec3(.150,.235,.430), mid*.55);
    col = mix(col, vec3(.200,.310,.540), big*.50);
    // plus marks on the 10-cell crossings
    vec2 m10 = abs(g-floor(g/10.+.5)*10.)*uPpc;
    if (min(m10.x,m10.y)<w*.75 && max(m10.x,m10.y)<4.*uDpr) col = mix(col, vec3(.34,.50,.78), .55);
    // centre axis
    float ax = 1.-smoothstep(w*.5,w*.5+.6,abs(g.x-uDim.x*.5)*uPpc);
    if (mod(floor(p.y/(4.*uDpr)),3.)<2.) col = mix(col, vec3(.95,.66,.32), ax*.42);
    // drop shadow of the parts
    vec2 sg = g-vec2(.55,.75);
    int sm = M(ivec2(floor(sg)));
    if (sm!=0) col *= .56;
  } else {
    col = mix(vec3(.030,.040,.088), vec3(.042,.058,.120), glow);
    if (mod(bp.x+bp.y,8.)<1.) col += vec3(.008,.012,.024);
    vec2 e = max(-g, g-uDim)*uPpc; float dd = max(e.x,e.y);
    if (dd<2.*uDpr) col = vec3(.34,.50,.80);
    else if (dd<5.*uDpr) col = vec3(.028,.042,.09);
    else if (dd<6.*uDpr) col = vec3(.13,.20,.36);
  }
  col *= vig;
  int m = inside ? M(c) : 0;
  float detail = smoothstep(3.*uDpr,6.*uDpr,uPpc);
  if (m!=0){
    col = cellColor(m,c,f,M(c-ivec2(0,1)),M(c+ivec2(0,1)),M(c-ivec2(1,0)),M(c+ivec2(1,0)),detail,uTime);
    float seam = max(step(f.x*uPpc,1.),step(f.y*uPpc,1.))*smoothstep(7.*uDpr,11.*uDpr,uPpc);
    col *= 1.-seam*.10;
  } else if (inside) {
    // soft light from nearby stars and igniters
    vec3 s = vec3(0);
    for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++){
      if (i==0&&j==0) continue;
      int k = M(c+ivec2(i,j)); int gk = grp(k);
      if (k==4 || (gk>6&&gk<100)) s = max(s, texelFetch(uLut,ivec2(k,0),0).rgb*(k==4?.40:.16)*(abs(i)+abs(j)==2?.6:1.));
    }
    col += s;
  }
  o = vec4(col,1.);
}`;
