// GLSL ES 3.00 (WebGL2). Pixi prepends #version and precision.

export const mapVertex = /* glsl */ `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}
`;

/*
 * Layers, bottom to top:
 *   relief -> map-mode colour -> night darkening -> wasteland dust / desert storms
 *   -> industry smog -> data grid -> charter hexes -> highways -> city lights -> arcologies
 *   -> rivers / dry riverbeds -> province & faction borders -> hover / selection
 *
 * Per-province inputs (lookup textures indexed by province id):
 *   uColors  map-mode colour            uOwners  owner faction colour
 *   uInfo    r=dev g=industry b=data (0..10 stored as value*25)
 *   uCorp    charter corp colour (black = none)
 *   uFlags   r=terrain code*30  g=grayout(255)
 *   uCtrl    occupier faction colour (black = held by its owner)
 * Map-wide layer uCulture: r=urban density g=highways (255 major, 130 secondary) b=drowned land
 */
export const mapFragment = /* glsl */ `
in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uIds;
uniform sampler2D uRelief;
uniform sampler2D uCulture;
uniform sampler2D uColors;
uniform sampler2D uOwners;
uniform sampler2D uInfo;
uniform sampler2D uCorp;
uniform sampler2D uFlags;
uniform sampler2D uCtrl;

uniform vec2 uTexSize;
uniform float uZoom;      // device pixels per map texel
uniform float uHover;
uniform float uSelected;
uniform float uTime;
uniform float uPalRows;
uniform float uDevBoost;  // debug: preview future development
uniform float uNight;     // 0 = day relief, 1 = night view
uniform float uLights;    // strength of the lights layer

float decodeId(vec4 c) { return floor(c.r * 255.0 + 0.5) + floor(c.g * 255.0 + 0.5) * 256.0; }
float idAt(vec2 uv) { return decodeId(texture(uIds, uv)); }
vec4 lut(sampler2D t, float id) {
  return texture(t, vec2((mod(id, 256.0) + 0.5) / 256.0, (floor(id / 256.0) + 0.5) / uPalRows));
}
vec3 ownerOf(float id) { return lut(uOwners, id).rgb; }

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { return vnoise(p) * 0.6 + vnoise(p * 2.03 + 7.1) * 0.3 + vnoise(p * 4.1 + 3.3) * 0.1; }

// distance to the nearest hexagon edge, p in cell units
float hexDist(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 hc = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - hc.xy * s, p - (hc.zw + 0.5) * s);
  vec2 q = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw;
  q = abs(q);
  return 0.5 - max(dot(q, s * 0.5), q.x);
}

void main() {
  vec4 raw = texture(uIds, vUV);
  float id = decodeId(raw);
  vec3 rel = texture(uRelief, vUV).rgb;
  vec3 cul = texture(uCulture, vUV).rgb;
  float lum = dot(rel, vec3(0.299, 0.587, 0.114));
  float shade = clamp(0.62 + (lum - 0.72) * 2.6, 0.15, 1.25);

  vec2 tp = vUV * uTexSize;            // map texel position
  vec2 tc = floor(tp);
  vec2 texel = 1.0 / uTexSize;
  float px = 1.0 / uZoom;              // texels per device pixel
  float detail = smoothstep(0.35, 1.1, uZoom);   // fine patterns fade out when zoomed far out

  vec2 o1 = texel * max(px, 0.5);
  float n1 = idAt(vUV + vec2(o1.x, 0.0));
  float n2 = idAt(vUV - vec2(o1.x, 0.0));
  float n3 = idAt(vUV + vec2(0.0, o1.y));
  float n4 = idAt(vUV - vec2(0.0, o1.y));

  // ------------------------------------------------------------------ water
  if (id < 0.5) {
    vec3 col = vec3(0.018, 0.03, 0.055);
    vec2 g = abs(fract(tp / 128.0 - 0.5) - 0.5) * 128.0;
    col += vec3(0.04, 0.10, 0.16) * (1.0 - smoothstep(0.0, px * 1.3, min(g.x, g.y))) * 0.6;
    float coast = (n1 > 1.5 || n2 > 1.5 || n3 > 1.5 || n4 > 1.5) ? 1.0 : 0.0;
    vec2 o3 = texel * max(px * 3.0, 1.0);
    float halo = (idAt(vUV + vec2(o3.x, 0.0)) > 1.5 || idAt(vUV - vec2(o3.x, 0.0)) > 1.5 ||
                  idAt(vUV + vec2(0.0, o3.y)) > 1.5 || idAt(vUV - vec2(0.0, o3.y)) > 1.5) ? 1.0 : 0.0;
    col += vec3(0.10, 0.55, 0.75) * (coast * 0.55 + halo * 0.12);
    if (cul.b > 0.5) {
      // drowned land: old street grid glimmering under the sea
      float hatch = abs(fract((tp.x - tp.y) / 10.0) - 0.5) * 10.0;
      col += vec3(0.05, 0.25, 0.32) * (1.0 - smoothstep(0.0, px + 0.4, hatch)) * 0.5 * detail;
      float ghost = cul.r * step(0.82, hash(tc + floor(uTime * 0.7))) * (0.6 + 0.4 * sin(uTime * 2.0 + tc.x));
      col += vec3(0.15, 0.75, 0.9) * ghost * 0.7;
      col += vec3(0.05, 0.2, 0.25) * cul.r * 0.5;
    }
    finalColor = vec4(col, 1.0);
    return;
  }

  // ------------------------------------------------------------------ off-map land
  if (id < 1.5) {
    vec3 col = vec3(0.03, 0.034, 0.042) * (0.7 + shade * 0.35);
    float hatch = abs(fract((tp.x + tp.y) / 24.0) - 0.5) * 24.0;
    col += vec3(0.025, 0.03, 0.035) * (1.0 - smoothstep(0.0, px * 1.5 + 0.5, hatch));
    finalColor = vec4(col, 1.0);
    return;
  }

  // ------------------------------------------------------------------ province
  vec3 pc = lut(uColors, id).rgb;
  vec4 info = lut(uInfo, id) * 255.0 / 25.0;
  float dev = clamp(info.r + uDevBoost, 0.0, 10.0);
  float ind = clamp(info.g + uDevBoost * 0.7, 0.0, 10.0);
  float dat = clamp(info.b + uDevBoost * 0.8, 0.0, 10.0);
  vec4 flags = lut(uFlags, id) * 255.0;
  float terrain = floor(flags.r / 30.0 + 0.5);      // 4 = desert
  float grayout = step(128.0, flags.g) * (1.0 - smoothstep(2.0, 5.0, uDevBoost));
  vec3 corp = lut(uCorp, id).rgb;
  float hasCorp = step(0.02, corp.r + corp.g + corp.b);

  vec3 gray = vec3(lum * 0.30);
  vec3 col = mix(gray, pc * 0.66, 0.66) * shade;
  col *= mix(1.0, 0.32, uNight);

  // occupied: diagonal stripes in the occupier's colour
  vec3 ctrl = lut(uCtrl, id).rgb;
  if (ctrl.r + ctrl.g + ctrl.b > 0.02) {
    float sw = max(10.0, px * 9.0);
    float stripe = smoothstep(0.45, 0.55, fract((tp.x + tp.y) / sw));
    col = mix(col, ctrl * mix(0.62, 0.3, uNight) * shade, stripe * 0.8);
  }

  // wasteland: bleached, dusty, grainy
  float waste = 1.0 - smoothstep(0.5, 2.0, dev);
  col = mix(col, vec3(lum * 0.42, lum * 0.37, lum * 0.30) * mix(1.0, 0.5, uNight), waste * 0.45);
  col += (hash(tc) - 0.5) * 0.05 * waste * detail;

  // desert dust storms drifting east
  if (abs(terrain - 4.0) < 0.5) {
    float dust = fbm(tp / 90.0 + vec2(uTime * 0.05, uTime * 0.012));
    col = mix(col, vec3(0.55, 0.42, 0.28) * mix(1.0, 0.4, uNight), smoothstep(0.55, 0.85, dust) * 0.35);
  }

  float urban = cul.r;
  float d01 = dev / 10.0;

  // industry: orange smog and furnace glow around the cities
  float smog = smoothstep(0.3, 0.7, urban) * (ind / 10.0) * smoothstep(0.45, 0.8, fbm(tp / 30.0 + vec2(uTime * 0.03, 0.0)));
  col += vec3(0.85, 0.32, 0.08) * smog * 0.3 * uLights;

  // data: sovereign-net scan grid over well-connected provinces
  float gridOn = smoothstep(4.0, 9.0, dat) * detail;
  vec2 g = abs(fract(tp / 16.0) - 0.5) * 16.0;
  float gridLine = 1.0 - smoothstep(0.0, px * 1.1 + 0.2, min(g.x, g.y));
  float sweep = smoothstep(0.92, 1.0, fract(tp.y / 400.0 - uTime * 0.08));
  col += vec3(0.1, 0.7, 0.9) * gridLine * gridOn * (0.06 + sweep * 0.25) * uLights;

  // corporate charter: hex lattice in the corp's colour
  if (hasCorp > 0.5) {
    float hd = hexDist(tp / 14.0);
    float hexLine = 1.0 - smoothstep(0.0, px / 14.0 * 1.5 + 0.02, hd);
    col = mix(col, corp * 0.35, 0.18);
    col += corp * hexLine * 0.45 * detail;
  }

  // highways: major roads light up from dev 2, secondary from dev 4, data pulses from dev 6
  float major = step(0.9, cul.g);
  float minor = step(0.35, cul.g) * (1.0 - major);
  float roadLit = major * smoothstep(1.5, 3.0, dev) + minor * smoothstep(3.5, 5.5, dev) * 0.6;
  vec3 roadCol = mix(vec3(1.0, 0.62, 0.28), vec3(0.3, 0.9, 1.0), smoothstep(4.0, 8.0, dev));
  float pulse = smoothstep(0.82, 1.0, fract((tc.x + tc.y) * 0.035 - uTime * 0.9)) * smoothstep(5.5, 7.5, dev);
  float flicker = mix(1.0, step(0.45, hash(tc * 0.1 + floor(uTime * 4.0))), grayout);
  col += roadCol * roadLit * (0.55 + pulse * 1.0) * uLights * flicker * mix(0.5, 1.0, detail);

  // city lights spread outward from the cores as development rises
  float thr = mix(0.97, 0.12, pow(d01, 1.5));
  float pot = urban + (vnoise(tp / 9.0) - 0.5) * 0.18;
  float lit = smoothstep(thr, thr + 0.16, pot);
  float grain = mix(0.75 + 0.25 * vnoise(tp / 3.0), 0.25 + 1.2 * hash(tc), smoothstep(1.0, 2.5, uZoom));
  vec3 warm = vec3(1.0, 0.62, 0.28);
  vec3 neon = mix(vec3(0.1, 0.85, 1.0), vec3(1.0, 0.2, 0.7), step(0.55, vnoise(tp / 6.0)));
  // neon takes over in the cores first, suburbs stay sodium-orange longer
  vec3 lightCol = mix(warm, neon, smoothstep(4.5, 8.5, dev) * smoothstep(0.35, 0.75, urban));
  float bright = lit * (0.1 + 0.9 * urban * urban) * (0.55 + 0.45 * d01);
  col += lightCol * bright * grain * flicker * uLights;

  // arcologies: hive lattice over the densest cores at the top of the tree
  float arco = smoothstep(8.5, 10.0, dev) * smoothstep(0.72, 0.9, urban);
  if (arco > 0.0) {
    float hd = hexDist(tp / 5.0);
    float cell = 1.0 - smoothstep(0.0, px / 5.0 * 1.5 + 0.04, hd);
    col += mix(vec3(0.2, 1.0, 1.0), vec3(1.0, 0.3, 0.9), 0.5 + 0.5 * sin(uTime * 1.5 + tp.x * 0.05)) * cell * arco * 0.8;
    col += vec3(0.6, 0.9, 1.0) * arco * 0.25;
  }

  // rivers (255) and dry riverbeds (128)
  if (raw.b > 0.9) col = mix(col, vec3(0.30, 0.70, 0.95) * mix(1.0, 0.6, uNight), 0.45);
  else if (raw.b > 0.4) {
    float dash = step(0.45, fract((tp.x + tp.y) / 7.0));
    col = mix(col, vec3(0.62, 0.45, 0.28) * mix(1.0, 0.5, uNight), 0.55 * dash);
  }

  // borders
  vec3 own = ownerOf(id);
  vec2 o2 = texel * max(px * 2.2, 0.7);
  bool factionEdge = false;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982;
    float nb = idAt(vUV + vec2(cos(a), sin(a)) * o2);
    if (nb > 1.5 && distance(ownerOf(nb), own) > 0.01) factionEdge = true;
  }
  bool provEdge = (n1 != id) || (n2 != id) || (n3 != id) || (n4 != id);

  if (id == uHover) col += vec3(0.07, 0.08, 0.09);
  if (id == uSelected) col = mix(col, pc, 0.3) + vec3(0.06) * (0.6 + 0.4 * sin(uTime * 4.0));

  if (provEdge) col = mix(col, vec3(0.0), 0.55);
  if (factionEdge) col = mix(col, own * 1.25 + 0.08, 0.8);
  if (provEdge && id == uSelected) col = vec3(0.95, 1.0, 1.0);
  else if (provEdge && id == uHover) col = mix(col, vec3(0.85, 0.95, 1.0), 0.6);

  finalColor = vec4(col, 1.0);
}
`;
