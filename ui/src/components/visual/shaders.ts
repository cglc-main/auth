/**
 * The three passes that draw the desk (the engine of bulbashenko.com's typewriter):
 *
 * 1. SCENE ray-marches a signed distance field at 2x3 samples per character cell: light, material, depth.
 * 2. CELLS turns the six samples of a cell into one character, its ink and its material.
 * 3. PRINT fills each cell with the colour of its material and prints the shadow over it as characters.
 */

export const KEYS = 3
export const TENTACLE_POINTS = 9

export const VERT = /* glsl */ `#version 300 es
in vec2 a;
void main(){
  gl_Position = vec4(a, 0., 1.);
}
`

export const SCENE = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
// 1 unit = 100 CSS px on the plane of the sheet, z = 0. x right, y up, z towards the viewer.
// The camera looks straight at the sheet, so the HTML stays flat, but everything else has real depth.
uniform vec2 uRes, uView;
uniform vec3 uCam;
uniform float uT, uSmall;
// the drone: where it is and its size, how it is turned, where the iris points, upper and lower lid (1 is shut)
uniform vec4 uEye;
uniform vec3 uRot;
uniform vec2 uLook, uLid;
uniform vec3 uTen[18], uTenC[2], uTenH[2];
uniform float uTenR;
// the machine: its place, the paper, its size, the slope of its bed, its keys
uniform vec4 uRig, uPap, uMac, uBed, uKeyN, uKey[3];
uniform vec3 uFeedAt;
uniform float uKeyZ[3], uBall, uHit, uFeed, uStack, uTurn;
uniform int uLit;
uniform vec4 uSafe, uShr, uGear;
uniform vec3 uFloor;
uniform float uDoor, uPile, uSpill, uLamp, uSpin, uPair;
// the used paper: its two edges, how much was typed so far, the period of its stripes
uniform vec3 uA[26], uB[26];
uniform float uTop, uPer;
float smin(float a, float b, float k){
  float h = max(k - abs(a-b), 0.) / k;
  return min(a,b) - h*h*k*.25;
}
float smax(float a, float b, float k){
  return -smin(-a, -b, k);
}
float ell(vec3 p, vec3 r){
  float k0 = length(p/r), k1 = length(p/(r*r));
  return k0*(k0-1.)/max(k1, 1e-4);
}
float cap(vec3 p, vec3 a, vec3 b, float r){
  vec3 pa = p-a, ba = b-a;
  float h = clamp(dot(pa,ba)/dot(ba,ba), 0., 1.);
  return length(pa-ba*h)-r;
}
float box(vec3 p, vec3 b, float r){
  vec3 q = abs(p)-b+r;
  return length(max(q,0.)) + min(max(q.x,max(q.y,q.z)),0.) - r;
}
float cylx(vec3 p, float r, float h){
  vec2 d = abs(vec2(length(p.yz), p.x))-vec2(r,h);
  return min(max(d.x,d.y),0.)+length(max(d,0.));
}
float tor(vec3 p, float R, float r){
  return length(vec2(length(p.xz)-R, p.y)) - r;
}
mat2 rot(float a){
  float c = cos(a), s = sin(a);
  return mat2(c,-s,s,c);
}
// how wide one sample is
float grain(){
  return uView.x/uRes.x;
}
float h1(float x){
  return fract(sin(x*127.1)*43758.5453);
}
vec2 U(vec2 a, vec2 b){
  return a.x < b.x ? a : b;
}
// materials: 0 eyeball, 1 void, 2 hot, 3 metal, 4 machine, 5 rubber, 6 paper, 7 safe, 8 shredder, 9 floor, 10 small keys, 11 named keys, 12 the key that is down, 13 stripe on the paper

// The eye of bulbaOS: a ball with an iris, two lids with lashes, two rings that turn around it, five short tentacles.
vec2 eyeball(vec3 p){
  float L = length(p);
  vec3 ld = normalize(vec3(uLook.x*.75, uLook.y*.55, 1.));
  float aa = acos(clamp(dot(p/max(L,1e-4), ld), -1., 1.));
  vec2 res = vec2(L-.62-.018*smoothstep(.56,.52,aa), aa < .25 ? 1. : aa < .53 ? 2. : 0.);
  res = U(res, vec2(length(p-ld*.63-vec3(.09,.10,.02))-.045, 0.));
  // upper lid with lashes, lower lid
  float op = mix(.98, 0., uLid.x);
  vec3 q = p;
  q.yz *= rot(op);
  float l1 = max(abs(L-.71)-.028, -q.y);
  l1 = min(l1, tor(q, .71, .04));
  float sa = atan(q.y, q.z), id = clamp(floor((sa-.5)/.36+.5), 0., 5.), a0 = .5+id*.36;
  vec2 hy = vec2(q.z*cos(a0)+q.y*sin(a0), -q.z*sin(a0)+q.y*cos(a0));
  float t = clamp((hy.x-.70)/.42, 0., 1.), sp = (length(vec3(q.x, hy.y, hy.x-(.70+t*.42)))-mix(.095,.004,t))*.8;
  q = p;
  q.yz *= rot(-mix(.98, 0., uLid.y)*.7);
  l1 = min(l1, min(max(abs(L-.71)-.028, q.y), tor(q, .71, .04)));
  res = U(res, vec2(l1, 3.));
  res = U(res, vec2(sp, 2.));
  // the rings, three beads on the inner one
  vec3 o1 = p;
  o1.yz *= rot(1.);
  o1.xy *= rot(.3);
  o1.xz *= rot(uT*.7);
  float ring = tor(o1, 1.04, .034), k = 6.28318/3., w = atan(o1.z, o1.x);
  w = mod(w+k*.5, k)-k*.5;
  float rr = length(o1.xz);
  res = U(res, vec2(length(vec3(rr*cos(w)-1.04, o1.y, rr*sin(w)))-.085, 2.));
  vec3 o2 = p;
  o2.yz *= rot(-.6);
  o2.xy *= rot(-.75);
  o2.xz *= rot(-uT*.5);
  res = U(res, vec2(min(ring, tor(o2, 1.20, .034)), 3.));
  // short tentacles, one evaluated per sector
  k = 6.28318/5.;
  w = atan(p.z, p.x)+.3;
  float sec = floor(w/k+.5);
  w -= sec*k;
  rr = length(p.xz);
  vec3 f = vec3(rr*cos(w), p.y, rr*sin(w));
  float dn = clamp((-p.y-.60)/1.15, 0., 1.);
  float bx = .30+dn*.42+.10*sin(dn*5.-uT*2.+sec*1.7)*dn, bz = .12*sin(dn*4.-uT*1.6+sec)*dn;
  float te = length(vec3(f.x-bx, f.y+.60+dn*1.15, f.z-bz))-mix(.085,.04,dn)-.012*sin(dn*46.);
  return U(res, vec2(te*.62, dn > .95 ? 2. : 3.));
}
vec2 drone(vec3 p){
  vec3 q = (p-uEye.xyz)/uEye.w;
  float far = length(q-vec3(0.,-.30,0.));
  if (far > 2.1) return vec2((far-1.75)*uEye.w, 0.);
  q.xy *= rot(uRot.z);
  q.yz *= rot(uRot.y);
  q.xz *= rot(uRot.x);
  vec2 r = eyeball(q);
  r.x *= uEye.w*.88;
  return r;
}
// The two long tentacles: one holds the sheet, the other rests on the machine and presses things.
vec2 tentacles(vec3 p){
  vec2 r = vec2(99., 3.);
  for (int i = 0; i < 2; i++) {
    float far = box(p-uTenC[i], uTenH[i], 0.);
    if (far > .4) {
      r.x = min(r.x, far-.1);
      continue;
    }
    for (int j = 0; j < 8; j++) {
      vec3 a = uTen[i*9+j], b = uTen[i*9+j+1], pa = p-a, ba = b-a;
      float h = clamp(dot(pa,ba)/dot(ba,ba), 0., 1.), t = (float(j)+h)/8.;
      r = U(r, vec2((length(pa-ba*h)-uTenR*mix(1.15, .62, t)-uTenR*.14*sin(t*70.))*.8, 3.));
    }
    r = U(r, vec2(length(p-uTen[i*9+8])-uTenR*1.05, 2.));
  }
  return r;
}
// Into the frame of the machine. x from its middle, y from the line where it types.
vec3 rig(vec3 p){
  vec2 w = p.xy-uRig.xy;
  w *= rot(uRig.z);
  return vec3(w.x, w.y+uRig.w, p.z);
}
vec2 machine(vec3 w){
  // the bed runs from (y,z) b0 under the sheet to b1 near the viewer
  vec3 p = rig(w);
  float W = uMac.x, s = uMac.z, P = uPap.y;
  vec2 b0 = uBed.xy, b1 = uBed.zw;
  float far = box(p-vec3(0.,(uPap.z+b1.x)*.5,.5), vec3(W+1.2*s, (uPap.z-b1.x)*.5+.5*s, b1.y+.3), 0.);
  if (far > .5) return vec2(far-.1, 4.);
  // on a narrow screen the sheet ends in a curl
  vec3 c = p-vec3(0., uPap.z, -.20*s);
  vec2 r = uSmall > .5 ? vec2(cylx(c, .22*s, P), 6.) : vec2(9., 6.);
  // the body is skipped up here, but a slanted ray must not jump past it
  if (p.y >= 1.2*s) r.x = min(r.x, p.y-1.2*s+.25*s);
  else {
    // body: a round hood behind the type line, a sloping bed with two cheeks in front
    float bo = box(p-vec3(0.,-.46*s,-.12*s), vec3(W-.16*s, .40*s, .62*s), .26*s);
    // along the slope, and out of it
    vec2 d = normalize(b1-b0);
    float len = length(b1-b0);
    vec2 q2 = p.yz-b0;
    vec2 q = vec2(dot(q2, d), dot(q2, vec2(-d.y, d.x)*-1.));
    float bed = box(vec3(p.x, q.x-len*.5, q.y+.30*s), vec3(W-.10*s, len*.5+.10*s, .26*s), .10*s);
    float ch = box(vec3(abs(p.x)-W+.12*s, q.x-len*.5, q.y+.12*s), vec3(.17*s, len*.5+.16*s, .30*s), .14*s);
    bo = smin(smin(bo, bed, .10*s), ch, .05*s);
    r = U(r, vec2(bo*.92, 4.));
    r = U(r, vec2(box(p-vec3(0.,-.11*s,.18*s), vec3(P+.08*s,.06*s,.10*s), .03*s), 5.));
    // the chrome: a lip along the front, a strip with two bolts on each cheek
    r = U(r, vec2(box(vec3(p.x, q.x-len-.02*s, q.y+.02*s), vec3(W-.34*s, .045*s, .06*s), .02*s), 3.2));
    vec3 c3 = vec3(abs(p.x)-W+.12*s, q.x-len*.5, q.y-.17*s);
    r = U(r, vec2(box(c3, vec3(.045*s, len*.5-.16*s, .03*s), .015*s), 3.2));
    c3.y = abs(c3.y)-len*.5+.02*s;
    r = U(r, vec2(ell(c3, vec3(.11,.11,.08)*s)*.8, 3.2));
    // the lever that sends the carriage back
    vec3 lv = p-vec3(P+.30*s, .02*s, .10*s);
    r = U(r, vec2(min(cap(lv, vec3(0.), vec3(.16,-.06,.50)*s, .06*s), cap(lv, vec3(.16,-.06,.50)*s, vec3(.34,.30,.66)*s, .06*s)), 3.2));
    r = U(r, vec2(length(lv-vec3(.36,.36,.68)*s)-.115*s, 2.));
    // roller ends and knobs
    vec3 k = vec3(abs(p.x), p.y-.10*s, p.z+.26*s);
    if (k.x > P+.02) r = U(r, vec2(cylx(k, .15*s, P+.46*s), 3.));
    float an = atan(k.z,k.y)+uTurn, rr = .31*s-.035*s*step(.5, fract(an*9./6.28318));
    r = U(r, vec2(max(length(k.yz)-rr, abs(k.x-P-.48*s)-.13*s)*.8, fract(an*9./6.28318) > .70 ? 3. : 5.));
    // type ball on its carrier
    vec3 t = p-vec3(uBall,.06*s+.09*s*uHit,.24*s);
    r = U(r, vec2(length(t)-.20*s+.012*s*step(.5, fract(atan(t.x,t.z)*2.2+t.y*3./s)), 2.));
    r = U(r, vec2(box(t+vec3(0.,.22*s,.02), vec3(.24*s,.07*s,.12*s), .03), 3.));
    // small round keys on the slope that play by themselves
    if (uKeyN.x > .5) {
      float pt = .33*s, row = clamp(floor((q.x-.42*s)/(.27*s)+.5), 0., uKeyN.x-1.);
      vec3 kk = vec3(p.x+mod(row, 2.)*pt*.5, q.x-.42*s-row*.27*s, q.y);
      float id = clamp(floor(kk.x/pt+.5), -uKeyN.y, uKeyN.y);
      kk.x -= id*pt;
      id += row*40.;
      float dn = (abs(id-uKeyN.z) < .5 || abs(id-uKeyN.w) < .5) ? .09*s : 0.;
      r = U(r, vec2(ell(kk-vec3(0.,0.,.06*s-dn), vec3(.12,.10,.11)*s)*.8, 10.));
    }
    // the section keys: a frame around a flat face
    for (int i = 0; i < 3; i++) {
      vec4 K = uKey[i];
      if (K.z < .01) continue;
      vec3 e = p-vec3(K.xy, uKeyZ[i]);
      float bd = max(abs(e.x)-K.z, abs(e.y)-K.w);
      if (bd > .5) {
        r.x = min(r.x, bd-.1);
        continue;
      }
      r = U(r, vec2(box(e+vec3(0.,0.,.07*s), vec3(K.z, K.w, .07*s), .035*s), i == uLit ? 12. : 11.));
    }
  }
  // the paper in use, carried on the machine
  {
    vec3 f = p-uFeedAt.xyz;
    // a roll on a spindle, its end towards us
    {
      float R = (.15+.50*uStack)*s;
      vec2 dd = abs(vec2(length(f.xy), f.z))-vec2(R, .24*s);
      if (uStack > .01) r = U(r, vec2(min(max(dd.x,dd.y),0.)+length(max(dd,0.)), 6.));
      dd = abs(vec2(length(f.xy), f.z-.06*s))-vec2(.13*s, .28*s);
      r = U(r, vec2(min(max(dd.x,dd.y),0.)+length(max(dd,0.)), 3.));
      if (uStack > .01) r = U(r, vec2(box(f-vec3(.50*s,R-.02*s,0.), vec3(.50*s,.025*s,.20*s), .01*s), 6.));
      r = U(r, vec2(cap(f, vec3(0.,0.,-.30*s), vec3(.66*s,-1.2*s,-.40*s), .08*s), 3.));
    }
  }
  return r;
}
// A safe. The door hangs on the left; behind it there is a key on a hook.
vec2 safe(vec3 p){
  float hw = uSafe.z, H = uSafe.w, s = hw;
  vec3 q = p-vec3(uSafe.x, uSafe.y+H*.5, uFloor.y);
  float far = box(q-vec3(-uDoor*.35*s,0.,.3*s), vec3(hw*(1.12+uDoor*.5), H*.5+.1*s, 1.*s+uDoor*hw*.8), 0.);
  if (far > .4) return vec2(far-.1, 7.);
  float b = box(q, vec3(hw, H*.5-.10*s, .62*s), .10*s), ih = H*.5-.30*s;
  vec2 r = vec2(smax(b, -box(q-vec3(0.,0.,.45*s), vec3(hw-.20*s, ih, .80*s), .05*s), .03*s), 7.);
  r = U(r, vec2(box(q-vec3(0.,0.,-.42*s), vec3(hw-.15*s, ih, .06*s), 0.), 1.));
  r = U(r, vec2(box(vec3(abs(q.x)-hw+.24*s, q.y+H*.5-.05*s, q.z-.25*s), vec3(.13,.08,.15)*s, .03*s), 5.));
  if (uDoor > .02) {
    vec3 k = q-vec3(0.,.16*s,-.05*s);
    float ky = tor(k.xzy, .20*s, .065*s);
    ky = min(ky, cap(k, vec3(0.,-.20*s,0.), vec3(0.,-.68*s,0.), .06*s));
    ky = min(ky, box(k-vec3(.13*s,-.60*s,0.), vec3(.12,.05,.05)*s, .01*s));
    ky = min(ky, box(k-vec3(.11*s,-.42*s,0.), vec3(.10,.05,.05)*s, .01*s));
    r = U(r, vec2(ky, 2.));
  }
  vec3 d = q-vec3(-hw+.16*s, 0., .60*s);
  d.xz *= rot(-uDoor*1.9);
  float dw = hw-.16*s;
  float dr = box(d-vec3(dw,0.,0.), vec3(dw, ih+.04*s, .09*s), .05*s);
  r = U(r, vec2(smax(dr, -max(abs(box(vec3(d.xy-vec2(dw,0.), 0.), vec3(dw-.16*s, ih-.12*s, 1.), 0.))-.025*s, .05*s-d.z), .02*s), 7.));
  vec3 w = d-vec3(dw*1.05, 0., .22*s);
  w.xy *= rot(uDoor*2.4+uTurn*.25);
  float an = mod(atan(w.y, w.x)+.6283, 1.25664)-.6283, rr = length(w.xy);
  r = U(r, vec2(min(tor(w.xzy, .30*s, .05*s), cap(vec3(rr*cos(an), rr*sin(an), w.z), vec3(0.), vec3(.42*s,0.,0.), .045*s)), 3.));
  r = U(r, vec2(length(w)-.10*s, 2.));
  return r;
}
vec2 shredder(vec3 p){
  float hw = uShr.z, H = uShr.w, s = hw/.95;
  vec3 q = p-vec3(uShr.x, uShr.y, uFloor.z);
  q.xz *= rot(.30);
  float far = box(q-vec3(0.,H*.5+.1*s,0.), vec3(hw*1.25, H*.5+.3*s, .85*s), 0.);
  if (far > .4) return vec2(far-.1, 8.);
  float hy = H-.30*s;
  vec3 h = q-vec3(0.,hy,0.);
  float b = box(h, vec3(hw*1.04,.30*s,.58*s), .08*s);
  b = smax(b, -box(h-vec3(0.,.30*s,-.02*s), vec3(hw*.84,.22*s,.12*s), .02*s), .04*s);
  vec2 r = vec2(b, 8.);
  r = U(r, vec2(box(q-vec3(0.,hy*.5,.02*s), vec3(hw*.78, hy*.5-.1*s, .08*s), 0.), 1.));
  r = U(r, vec2(box(h-vec3(0.,.06*s,-.02*s), vec3(hw*.86,.12*s,.12*s), 0.), 1.));
  r = U(r, vec2(length(vec3(h.x-hw*.66, h.y+.04*s, h.z-.58*s))-.10*s, 2.5));
  vec3 t = h-vec3(0.,.27*s,.17*s);
  t.x = mod(t.x+9.*.24*s, .24*s)-.12*s;
  if (abs(h.x) < hw*.82) r = U(r, vec2(cap(t, vec3(0.), vec3(0.,.17*s,-.06*s), .05*s)*.8, 3.));
  float bh = hy-.26*s;
  vec3 c = q-vec3(0.,bh*.5,0.);
  float bin = box(c, vec3(hw*.95, bh*.5, .50*s), .08*s);
  bin = smax(bin, -box(c-vec3(0.,.02*s,.45*s), vec3(hw*.74, bh*.5-.16*s, .42*s), .06*s), .03*s);
  r = U(r, vec2(bin, 8.));
  vec3 z = q;
  float pt = .13*s, id = floor(z.x/pt), hh = h1(id+7.);
  if (abs(z.x) < hw*.72) {
    float pile = .20*s+uPile*(bh-.5*s)*(.80+.20*sin(id*1.9));
    r = U(r, vec2(box(z-vec3(0.,pile*.5+.08*s,.16*s), vec3(hw*.74, pile*.5, .20*s), 0.)*.5, 6.));
    if (uSpill > .01) {
      float ln = (bh-pile)*uSpill*(.70+.30*hh);
      vec3 v = vec3(z.x-(id+.5)*pt+.025*s*sin(z.y*9./s+hh*6.+uT*3.), z.y-bh+ln*.5, z.z-.24*s);
      r = U(r, vec2(box(v, vec3(.042*s, ln*.5, .03*s), 0.)*.6, 6.));
    }
  }
  return r;
}
// The gear hangs in the corner, turned a little away, so its thickness shows as it goes round.
vec3 cogw(vec3 q){
  vec3 c = normalize(uCam-uGear.xyz);
  q.xz *= rot(atan(c.x, c.z)+.30);
  q.yz *= rot(atan(c.y, length(c.xz))-.20);
  return q;
}
// Two gears in one plane with teeth of one size, 8 and 6 of them. The second one is turned so that its teeth always fall into the gaps of the first.
// k spokes; w: windows from, to, half a spoke. Gives the outline and the windows
vec2 cog1(vec2 q, float n, float u, float th, float k, vec3 w){
  float s = 6.28318/n, P = 1.03*n*u, r = length(q), a = mod(atan(q.y, q.x)-th+s*.5, s)-s*.5;
  vec2 t = r*vec2(cos(a), abs(sin(a)));
  float g = min(r-P+1.65*u, max(max(t.x-P-1.65*u, t.y-1.36*u+.20*(t.x-P)), P-3.4*u-t.x));
  s = 6.28318/k;
  a = mod(atan(q.y, q.x)-th+s*.5, s)-s*.5;
  return vec2(g, max(max(w.x*u-r, r-w.y*u), w.z*u-r*abs(sin(a))));
}
vec2 gear(vec3 p){
  float u = uGear.w/8.;
  vec3 q = cogw(p-uGear.xyz);
  vec2 dir = vec2(cos(uPair), sin(uPair)), c = dir*14.42*u;
  float far = length(q-vec3(c*.5, 0.))-18.*u;
  if (far > .3) return vec2(far, 3.);
  bool fine = grain() < .62*u;
  vec2 g = cog1(q.xy, 8., u, uSpin, 4., fine ? vec3(2.7, 5.2, .80) : vec3(2.5, 4.2, -9.)), g2 = cog1(q.xy-c, 6., u, uPair+3.14159-1.0472*(.5-(uPair-uSpin)/.785398), 3., fine ? vec3(1.8, 3.6, .65) : vec3(1.2, 2.7, -9.));
  bool two = g2.x < g.x;
  if (two) g = g2;
  vec2 d = vec2(g.x, abs(q.z)-2.*u);
  float b0 = min(max(d.x, d.y), 0.)+length(max(d, 0.))-.10*u;
  b0 = max(b0, -max(g.y, .9*u-q.z));
  d = vec2(b0*.8, g.y < -.02*u && q.z < 1.2*u && d.x < -.2*u ? 1. : two ? 3.44 : 3.34);
  // the pins they turn on
  vec2 b = vec2(length(q.xy)-1.35*u, abs(q.z-1.4*u)-1.5*u), b2 = vec2(length(q.xy-c)-1.1*u, b.y);
  d = U(d, vec2(min(max(b.x, b.y), 0.)+length(max(b, 0.)), 3.38));
  return U(d, vec2(min(max(b2.x, b2.y), 0.)+length(max(b2, 0.)), 3.48));
}
vec2 map(vec3 p){
  vec2 r = U(drone(p), tentacles(p));
  r = U(r, machine(p));
  r = U(r, safe(p));
  r = U(r, shredder(p));
  return U(r, gear(p));
}
// Used paper: a band between two edges, already projected. xy on the screen, uA.z depth, uB.z length so far. Gives along, across, depth.
vec4 strip(vec2 p){
  vec4 best = vec4(-1., 0., 0., -99.);
  for (int i = 0; i < 24; i++) {
    vec3 a = uA[i], b = uB[i], c = uA[i+1], d = uB[i+1];
    vec2 lo = min(min(a.xy,b.xy),min(c.xy,d.xy)), hi = max(max(a.xy,b.xy),max(c.xy,d.xy));
    if (p.x < lo.x || p.y < lo.y || p.x > hi.x || p.y > hi.y) continue;
    for (int k = 0; k < 2; k++) {
      vec2 A = k == 0 ? a.xy : d.xy, B = k == 0 ? b.xy : c.xy, C = k == 0 ? c.xy : b.xy, v0 = B-A, v1 = C-A, v2 = p-A;
      float D = v0.x*v1.y-v1.x*v0.y;
      if (abs(D) < 1e-5) continue;
      float u = (v2.x*v1.y-v1.x*v2.y)/D, v = (v0.x*v2.y-v2.x*v0.y)/D;
      if (u < -.01 || v < -.01 || u+v > 1.01) continue;
      vec2 m = k == 0 ? vec2(u, v) : vec2(1.-u, 1.-v);
      float z = mix(a.z, c.z, m.y);
      if (z < best.w) continue;
      best = vec4(mix(b.z, d.z, m.y), m.x, (float(i)+m.y)/24., z);
    }
  }
  return best;
}
// Paper is dark, with glowing lines.
float sheet(float l, float line, float edge){
  return max(max(l*.24, line*.80*l), edge*l);
}
void main(){
  vec2 s = gl_FragCoord.xy/uRes*uView;
  s.y -= uView.y;
  vec3 ro = uCam, rd = normalize(vec3(s, 0.)-uCam);
  o = vec4(0.);
  vec2 pl = rig(vec3(s,0.)).xy;
  bool onPaper = abs(pl.x) < uPap.x && pl.y < uPap.z && pl.y > uPap.w;
  float end = (onPaper ? uCam.z+.03 : uCam.z+5.5)/-rd.z, t = (uCam.z-uMac.w)/-rd.z;
  vec2 d;
  bool hit = false;
  for (int i = 0; i < 110; i++){
    d = map(ro+rd*t);
    if (d.x < .0035) {
      hit = true;
      break;
    }
    t += d.x;
    if (t > end) break;
  }
  if (hit && t > end) hit = false;
  // the HTML shows through
  if (onPaper && !hit) {
    o.b = 1.;
    return;
  }
  float z = hit ? ro.z+rd.z*t : -99.;
  float fz = (uFloor.x-ro.y)/rd.y;
  vec3 fp = ro+rd*fz;
  bool onFloor = rd.y < -.001 && fp.z > -5.5 && (!hit || fz < t);
  vec4 r0 = strip(s);
  // it carries on the stripes and the lines of the sheet below
  if (r0.x >= 0. && r0.w > z) {
    vec2 A0 = uA[0].xy, ex = uB[0].xy-A0;
    float W = length(ex);
    ex /= W;
    vec2 q = vec2(dot(s-A0, ex), dot(s-A0, vec2(-ex.y, ex.x)));
    float Hm = .01, Hx = .01, da = 9., db = 9.;
    bool fold = uSmall < .5, back = fold ? r0.z > .48 : q.x > W;
    for (int i = 0; i < 24; i++) {
      if (fold && (i == 11 || (i > 11) != back)) continue;
      vec2 a = uA[i].xy, b = uA[i+1].xy-a;
      float n = length(b), k = clamp(dot(s-a, b)/(n*n+1e-6), 0., 1.);
      da = min(da, length(s-a-b*k));
      Hm = max(Hm, dot(a-A0, vec2(-ex.y, ex.x)));
      if (s.x >= a.x && s.x < a.x+b.x) Hx = max(Hx, mix(a.y, a.y+b.y, (s.x-a.x)/max(b.x, 1e-4))-A0.y);
      a = uB[i].xy;
      b = uB[i+1].xy-a;
      n = length(b);
      k = clamp(dot(s-a, b)/(n*n+1e-6), 0., 1.);
      db = min(db, length(s-a-b*k));
    }
    float ed = min(da, db), l, mt = 6.;
    // round the corner: its plain reverse
    if (back) {
      float e = da/max(da+db, .01);
      mt = 13.;
      if (fold) {
        float u = clamp(r0.z*2.-1., 0., 1.);
        l = .30*(.9*(1.-smoothstep(.0, .42, u))+.5*smoothstep(.62, 1., 1.-e)*smoothstep(.3, .5, u));
      } else l = .34*smoothstep(.5, 0., e);
    } else {
      float v = Hm*asin(clamp(q.y/Hm, 0., 1.)), u = (uTop-v)/uPer, row = floor(u*4.), fr = fract(u*4.);
      if (ed > .30 && fract(u) > .5) mt = 13.;
      float line = ed > .52 && q.y < Hm*.62 && fr > .30 && fr < .80 && h1(row+.5) > .30 && q.x < W*(.20+.62*h1(row)) ? 1. : 0., turn = fold ? (1.-smoothstep(.03, .22, da))*smoothstep(.45, .75, q.y/Hm) : smoothstep(.80, 1., q.y/Hm);
      l = max(.50*line, .34*turn);
    }
    if (ed < .05) l = .8;
    o = vec4(clamp(l, 0., 1.), mt/16., clamp(.5-r0.w/18., 0., 1.), 1.);
    return;
  }
  if (!hit || onFloor) {
    // boards that run to the far wall, and the shadows on them
    if (!onFloor) return;
    float w = 1.15, bx = abs(fract(fp.x/w)-.5), l = .046+.13*smoothstep(.455, .49, bx);
    l *= mix(1., .45, clamp(-fp.z/5.5, 0., 1.));
    vec2 e = (fp.xz-vec2(uRig.x, .3))/vec2(uMac.x*1.15, 1.7);
    if (dot(e,e) < 1.) l *= .25;
    e = (fp.xz-vec2(uSafe.x, uFloor.y))/vec2(uSafe.z*1.3, uSafe.z*1.3);
    if (dot(e,e) < 1.) l *= .2;
    e = (fp.xz-vec2(uShr.x, uFloor.z))/vec2(uShr.z*1.35, uShr.z*1.05);
    if (dot(e,e) < 1.) l *= .2;
    o = vec4(l, 9./16., 1., 1.);
    return;
  }
  vec3 p = ro+rd*t;
  vec2 e = vec2(1.,-1.)*.003;
  vec3 n = normalize(e.xyy*map(p+e.xyy).x + e.yyx*map(p+e.yyx).x + e.yxy*map(p+e.yxy).x + e.xxx*map(p+e.xxx).x);
  float k = uMac.z*.9, m = d.y;
  float ao = clamp(.45+.55*map(p+n*.14*k).x/(.14*k), 0., 1.) * clamp(.45+.55*map(p+n*.38*k).x/(.38*k), 0., 1.);
  float key = max(dot(n, normalize(vec3(-.55,.62,.56))), 0.), fil = max(dot(n, normalize(vec3(.8,-.1,.5))), 0.), rim = pow(1.-max(dot(n,-rd),0.), 3.);
  float l = (.07 + .84*pow(key,1.2) + .25*fil)*ao + .40*rim*max(n.x*.7+.45, 0.)*ao, spec = pow(max(dot(reflect(rd,n), normalize(vec3(-.4,.65,.65))),0.), 14.);
  if (m < .5) l = l*1.05+.16;
  // the gear is lit like a dish: bright towards the lamp, in shade on the far side, dark in the cuts
  if (m > 3.3 && m < 3.5) {
    bool two = m > 3.4, pin = fract(m*10.) > .6;
    vec3 a = cogw(n);
    float u = uGear.w/8.;
    vec2 q = cogw(p-uGear.xyz).xy-(two ? vec2(cos(uPair), sin(uPair))*14.42*u : vec2(0.));
    float di = dot(q, vec2(-.66, .75))/((two ? 7.8 : 9.8)*u);
    l = a.z > .75 ? pin ? .95 : .92-.34*smoothstep(.18, .62, -di) : .10+.30*max(dot(a, vec3(-.5, .8, 0.)), 0.);
    m = two != pin ? 2. : 3.;
  } else if (m > 2.4 && m < 2.6) {
    l = uLamp > .5 ? 1. : .12;
    m = 2.;
  } else if (m > 1.9 && m < 2.1) l = .56+.40*key+.10*fil;
  else if (m > 2.9 && m < 3.1) l = l*.85 + .5*spec + .08;
  else if (m > 3.1 && m < 3.3) {
    l = .46+.62*key*ao;
    m = 3.;
  } else if (m > .9 && m < 1.1) l = 0.;
  else if (m > 3.9 && m < 4.1) {
    vec3 q = rig(p);
    float s = uMac.z;
    l = l*.46 + .55*spec + .20*rim*ao;
    // the type bars, lying in their slot like a fan
    if (q.y < -.17*s && q.y > -.31*s && abs(q.x) < uPap.y-.06*s) {
      float c = 2.*grain(), N = max(2., floor(.20*s/c+.5));
      if (mod(floor(gl_FragCoord.x*.5)-floor(uRig.x/c+.5), N) < floor(N*.5)) {
        m = 3.;
        l = .55+.4*smoothstep(-.31, -.17, q.y/s);
      } else {
        m = 1.;
        l = 0.;
      }
    }
  } else if (m > 4.9 && m < 5.1) l = l*.20 + .22*spec;
  else if (m > 6.9 && m < 7.1) l = l*.62 + .25*rim*ao;
  else if (m > 7.9 && m < 8.1) l = l*.66 + .25*spec;
  else if (m > 9.9 && m < 10.1) l = .16+.95*key*ao;
  // a named key: the frame is drawn, the face is left empty for its name
  else if (m > 10.9) {
    vec3 q = rig(p);
    float in_ = 9.;
    for (int i = 0; i < 3; i++) {
      vec4 K = uKey[i];
      if (K.z < .01 || abs(q.z-uKeyZ[i]) > .17*uMac.z) continue;
      in_ = min(in_, max(abs(q.x-K.x)-K.z, abs(q.y-K.y)-K.w));
    }
    bool face = in_ < -.085*uMac.z;
    if (m > 11.5) {
      l = face ? .80 : .22+.2*key;
      if (!face) m = 11.;
    } else l = face ? 0. : .05;
  } else if (m > 5.9 && m < 6.1) {
    vec3 q = rig(p);
    float b = (.34+.74*key*ao+.14*fil), line = 0., edge = 0.;
    if (abs(q.y-uPap.z) < .3*uMac.z && abs(q.x) < uPap.y+.01 && abs(q.z) < .6*uMac.z) {
      float a = atan(q.y-uPap.z, q.z+.20*uMac.z), ex = uPap.y-abs(q.x);
      b = .50+.50*clamp(cos(a-.7), 0., 1.);
      if (ex < .16*uMac.z) edge = step(.5, fract(a*1.4+uFeed*2.));
      else if (ex > .5*uMac.z) line = fract(a*.62+uFeed*.9) < .34 && q.x < uPap.y*(h1(floor(a*.62+uFeed*.9))*.9) ? 1. : 0.;
      l = max(sheet(b, line, edge), .62*pow(max(cos(a-.9),0.), 9.));
    } else if (length(q.xy-uFeedAt.xy) < .72*uMac.z) {
      vec2 c = q.xy-uFeedAt.xy;
      float a = atan(c.y, c.x)/6.28318, rr = length(c)/(.11*uMac.z), R = (.15+.50*uStack)/.11;
      line = step(R-1.35, rr);
      if (abs(rr-R*.62) < .42 && fract(a*3.-uFeed*1.5) < .72) line = .8;
      l = .20+.62*line;
    } else l = b*(.20+.65*step(.45, h1(floor(p.x/.07)+floor(p.y/.13)*17.)));
  }
  // what stands further back gets less light
  l *= mix(1., m < .5 || m > 1.9 && m < 2.1 || m > 5.9 && m < 6.1 ? .80 : .50, clamp((-p.z-1.2)/6.5, 0., 1.));
  o = vec4(clamp(l, 0., 1.), m/16., clamp(.5-p.z/18., 0., 1.), 1.);
}`

export const CELLS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
uniform sampler2D uS;
uniform vec2 uGrid;
uniform float uTk;
float h(vec2 p){
  return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453);
}
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy), b = c*ivec2(2,3), hi = textureSize(uS, 0)-1;
  float v[6];
  float hit = 0.;
  int cnt[14];
  int ms[6];
  for (int i = 0; i < 14; i++) cnt[i] = 0;
  for (int i = 0; i < 6; i++){
    vec4 s = texelFetch(uS, b+ivec2(i%2, 2-i/2), 0);
    ms[i] = -1;
    if (s.a > .5) {
      int k = int(floor(s.g*16.+.5));
      ms[i] = k;
      hit += 1.;
      cnt[k]++;
    }
    v[i] = s.a > .5 ? s.r : 0.;
  }
  // the wall: drifting dust
  if (hit < 3.) {
    if (hit > 0. || texelFetch(uS, b, 0).b > .9) {
      o = vec4(0.);
      return;
    }
    float x = float(c.x), Y = uGrid.y-float(c.y), u = x*.055, w = Y*.12, n = sin(u+w*.8+uTk)*.5 + sin(u*.53-w*1.3)*.32 + sin((u+w)*.27-uTk)*.18;
    n = pow((n+1.)*.5, 3.);
    n *= 1.-smoothstep(.02, .22, textureLod(uS, (vec2(c)+.5)/uGrid, 5.).a);
    if (n < .22 || h(vec2(x,Y)) > .55+n*.4) {
      o = vec4(0.);
      return;
    }
    o = vec4((5.+floor(clamp(n*3.2, 0., 2.)))/255., 0., 0., .5);
    return;
  }
  int mat = 0;
  for (int i = 1; i < 14; i++) if (cnt[i] > cnt[mat]) mat = i;
  float sum = 0., n = 0.;
  for (int i = 0; i < 6; i++) if (ms[i] == mat) {
    sum += v[i];
    n += 1.;
  }
  float l = sum/n;
  // a step in depth leaves a dark line on the far side of it
  float z0 = texelFetch(uS, b+ivec2(0,1), 0).b, e = 0.;
  for (int i = 0; i < 4; i++) {
    vec4 q = texelFetch(uS, clamp(b+ivec2(i < 2 ? i*4-1 : 1, i < 2 ? 1 : (i-2)*5-1), ivec2(0), hi), 0);
    if (q.a > .5 && mat != 9 && q.b-z0 > (mat == 0 ? .05 : .022)) e = 1.;
  }
  if (e > 0. && mat != 2 && mat < 11) l *= .30;
  float t = clamp((1.-clamp((l-.05)/.80, 0., 1.)-.12)/.76, 0., 1.);
  if (mat == 0) t = clamp(t*1.2-.28, 0., 1.);
  if (mat == 4 || mat == 7 || mat == 8) t = clamp(.92-l*2.5, 0., .8);
  if (mat == 2) t *= mix(1., .35, smoothstep(.18, .48, l));
  if (mat == 9) t = l*1.5;
  if (mat == 6 || mat == 13) t = l*1.1;
  if (mat == 1) t = 1.;
  if (mat == 12 || (mat == 11 && l < .02)) t = 0.;
  o = vec4(floor(t*4.+.42)/255., t, float(mat)/16., 1.);
}`

export const PRINT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
uniform sampler2D uC, uAt;
uniform vec2 uGrid, uCell;
uniform float uH;
uniform vec3 uInk, uLine, uFill[14];
void main(){
  vec2 p = vec2(gl_FragCoord.x, uH-gl_FragCoord.y);
  ivec2 c = ivec2(floor(p/uCell)), q = ivec2(c.x, int(uGrid.y)-1-c.y);
  vec4 k = texelFetch(uC, q, 0);
  if (k.a < .3) {
    o = vec4(0.);
    return;
  }
  vec2 l = p-vec2(c)*uCell;
  float a = texelFetch(uAt, ivec2(floor(k.r*255.+.5)*uCell.x+l.x, l.y), 0).a;
  int m = int(floor(k.b*16.+.5));
  if (k.a < .8) {
    o = vec4(uFill[9]*a, a);
    return;
  }
  bool paper = m == 6 || m == 13;
  o = vec4(mix(paper ? uFill[m] : mix(uFill[m], uInk, .34*k.g), paper ? uLine : uInk, a), 1.);
}`
