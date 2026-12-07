/**
 * Transitions between two adjacent clips on a track. The incoming clip carries
 * the transition; it plays over the first `durationSec` of the incoming clip
 * while the outgoing clip continues past its out point (or holds its last
 * frame if the source ends). `code` selects the branch in TRANSITION_GLSL.
 */
export interface TransitionDefinition {
  id: string;
  name: string;
  code: number;
  defaultDurationSec: number;
  description: string;
}

export const TRANSITION_DEFINITIONS: readonly TransitionDefinition[] = [
  { id: 'cross-dissolve', name: 'Cross dissolve', code: 0, defaultDurationSec: 0.5, description: 'Blends one shot into the next.' },
  { id: 'fade-black', name: 'Dip to black', code: 1, defaultDurationSec: 0.6, description: 'Fades out to black, then in.' },
  { id: 'fade-white', name: 'Dip to white', code: 2, defaultDurationSec: 0.5, description: 'Fades out to white, then in.' },
  { id: 'whip-pan', name: 'Whip pan', code: 3, defaultDurationSec: 0.3, description: 'A fast blurred pan into the next shot.' },
  { id: 'zoom', name: 'Zoom', code: 4, defaultDurationSec: 0.3, description: 'Zooms through the cut.' },
  { id: 'slide-left', name: 'Slide left', code: 5, defaultDurationSec: 0.4, description: 'The next shot pushes in from the right.' },
  { id: 'slide-right', name: 'Slide right', code: 6, defaultDurationSec: 0.4, description: 'The next shot pushes in from the left.' },
  { id: 'slide-up', name: 'Slide up', code: 7, defaultDurationSec: 0.4, description: 'The next shot pushes in from below.' },
  { id: 'slide-down', name: 'Slide down', code: 8, defaultDurationSec: 0.4, description: 'The next shot pushes in from above.' },
  { id: 'wipe-left', name: 'Wipe left', code: 9, defaultDurationSec: 0.4, description: 'A soft edge wipes across to the left.' },
  { id: 'wipe-right', name: 'Wipe right', code: 10, defaultDurationSec: 0.4, description: 'A soft edge wipes across to the right.' },
  { id: 'circle-open', name: 'Circle reveal', code: 11, defaultDurationSec: 0.5, description: 'The next shot opens from the centre.' },
  { id: 'spin', name: 'Spin', code: 12, defaultDurationSec: 0.5, description: 'Spins out of one shot and into the next.' },
  { id: 'zoom-out', name: 'Zoom out', code: 13, defaultDurationSec: 0.5, description: 'The old shot shrinks away to reveal the new one.' },
  { id: 'blur-dissolve', name: 'Blur dissolve', code: 14, defaultDurationSec: 0.6, description: 'Softens into a blur and resolves on the next shot.' },
  { id: 'glitch-cut', name: 'Glitch', code: 15, defaultDurationSec: 0.35, description: 'Digital tearing hides the cut.' },
  { id: 'pixelate', name: 'Pixelate', code: 16, defaultDurationSec: 0.5, description: 'Breaks into blocks and rebuilds as the next shot.' },
  { id: 'flash-cut', name: 'Flash', code: 17, defaultDurationSec: 0.3, description: 'A bright white flash on the cut.' },
  { id: 'wipe-up', name: 'Wipe up', code: 18, defaultDurationSec: 0.4, description: 'A soft edge wipes upwards.' },
  { id: 'wipe-down', name: 'Wipe down', code: 19, defaultDurationSec: 0.4, description: 'A soft edge wipes downwards.' },
  { id: 'doors', name: 'Doors', code: 20, defaultDurationSec: 0.5, description: 'The old shot splits down the middle and slides away.' },
  { id: 'diagonal-wipe', name: 'Diagonal wipe', code: 21, defaultDurationSec: 0.45, description: 'A soft edge sweeps from corner to corner.' },
  { id: 'light-fade', name: 'Light fade', code: 22, defaultDurationSec: 0.6, description: 'Bright areas of the next shot appear first.' },
];

const BY_ID = new Map(TRANSITION_DEFINITIONS.map((d) => [d.id, d]));

export function transitionDefinition(id: string): TransitionDefinition | null {
  return BY_ID.get(id) ?? null;
}

/**
 * GLSL ES 3.0. Defines `vec4 applyTransition(int code, float p, vec2 uv)` that
 * reads the outgoing frame from uFrom and the incoming one from uTo.
 */
export const TRANSITION_GLSL = /* glsl */ `
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform float uAspect;

vec4 tFrom(vec2 uv) { return (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? vec4(0.0, 0.0, 0.0, 1.0) : texture(uFrom, uv); }
vec4 tTo(vec2 uv) { return (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? vec4(0.0, 0.0, 0.0, 1.0) : texture(uTo, uv); }

vec4 directionalBlur(sampler2D s, vec2 uv, vec2 dir) {
  vec4 acc = vec4(0.0);
  for (int i = -6; i <= 6; i++) acc += texture(s, uv + dir * float(i) / 6.0);
  return acc / 13.0;
}

vec4 boxBlur(sampler2D s, vec2 uv, float r) {
  vec4 acc = vec4(0.0);
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) acc += texture(s, uv + vec2(float(i), float(j) * uAspect) * r * 0.5);
  return acc / 25.0;
}

float tHash(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453); }

vec2 rotateUv(vec2 uv, float a, float zoom) {
  vec2 d = (uv - 0.5) * vec2(uAspect, 1.0);
  float c = cos(a);
  float s = sin(a);
  d = mat2(c, -s, s, c) * d / zoom;
  return d / vec2(uAspect, 1.0) + 0.5;
}

vec4 applyTransition(int code, float p, vec2 uv) {
  if (code == 12) {
    float a = p < 0.5 ? p * 3.14159265 : (p - 1.0) * 3.14159265;
    float z = 1.0 - sin(3.14159265 * p) * 0.45;
    return p < 0.5 ? tFrom(rotateUv(uv, a, z)) : tTo(rotateUv(uv, a, z));
  }
  if (code == 13) {
    float z = 1.0 - p;
    vec2 f = (uv - 0.5) / max(z, 0.001) + 0.5;
    bool inside = f.x >= 0.0 && f.x <= 1.0 && f.y >= 0.0 && f.y <= 1.0;
    vec4 to = texture(uTo, (uv - 0.5) / (1.15 - 0.15 * p) + 0.5);
    return inside ? mix(texture(uFrom, f), to, smoothstep(0.6, 1.0, p)) : to;
  }
  if (code == 14) {
    float r = sin(3.14159265 * p) * 0.03;
    return mix(boxBlur(uFrom, uv, r), boxBlur(uTo, uv, r), smoothstep(0.3, 0.7, p));
  }
  if (code == 15) {
    float k = sin(3.14159265 * p);
    float band = floor(uv.y * 18.0) + floor(p * 14.0) * 5.0;
    vec2 g = uv + vec2((tHash(vec2(band, 3.1)) - 0.5) * 0.25 * k * step(1.0 - 0.6 * k, tHash(vec2(band, 8.7))), 0.0);
    bool showTo = tHash(vec2(band, 1.3)) < p;
    vec4 c;
    if (showTo) c = vec4(tTo(g + vec2(0.012 * k, 0.0)).r, tTo(g).g, tTo(g - vec2(0.012 * k, 0.0)).b, 1.0);
    else c = vec4(tFrom(g + vec2(0.012 * k, 0.0)).r, tFrom(g).g, tFrom(g - vec2(0.012 * k, 0.0)).b, 1.0);
    return c;
  }
  if (code == 16) {
    float k = sin(3.14159265 * p);
    float cells = mix(400.0, 14.0, k);
    vec2 grid = vec2(cells * uAspect, cells);
    vec2 q = (floor(uv * grid) + 0.5) / grid;
    return mix(texture(uFrom, q), texture(uTo, q), smoothstep(0.4, 0.6, p));
  }
  if (code == 17) {
    float w = 1.0 - smoothstep(0.0, 0.5, abs(p - 0.5));
    return mix(p < 0.5 ? tFrom(uv) : tTo(uv), vec4(1.0), w * w);
  }
  if (code == 18) return mix(tFrom(uv), tTo(uv), 1.0 - smoothstep(p * 1.1 - 0.1, p * 1.1, uv.y));
  if (code == 19) return mix(tFrom(uv), tTo(uv), smoothstep(1.0 - p * 1.1, 1.1 - p * 1.1, uv.y));
  if (code == 20) {
    float half_ = p * 0.5;
    if (uv.x < 0.5 - half_) return tFrom(uv + vec2(half_, 0.0));
    if (uv.x > 0.5 + half_) return tFrom(uv - vec2(half_, 0.0));
    return tTo((uv - 0.5) / (1.1 - 0.1 * p) + 0.5);
  }
  if (code == 21) {
    float d = (uv.x + (1.0 - uv.y)) * 0.5;
    return mix(tFrom(uv), tTo(uv), 1.0 - smoothstep(p * 1.2 - 0.2, p * 1.2, d));
  }
  if (code == 22) {
    vec4 to = tTo(uv);
    float l = dot(to.rgb, vec3(0.299, 0.587, 0.114));
    return mix(tFrom(uv), to, smoothstep(1.0 - p * 1.25, 1.25 - p * 1.25, l));
  }
  if (code == 1) return p < 0.5 ? mix(tFrom(uv), vec4(0.0, 0.0, 0.0, 1.0), p * 2.0) : mix(vec4(0.0, 0.0, 0.0, 1.0), tTo(uv), p * 2.0 - 1.0);
  if (code == 2) return p < 0.5 ? mix(tFrom(uv), vec4(1.0), p * 2.0) : mix(vec4(1.0), tTo(uv), p * 2.0 - 1.0);
  if (code == 3) {
    float blur = sin(3.14159265 * p) * 0.08;
    vec4 a = directionalBlur(uFrom, uv + vec2(p, 0.0), vec2(blur, 0.0));
    vec4 b = directionalBlur(uTo, uv - vec2(1.0 - p, 0.0), vec2(blur, 0.0));
    return uv.x + p < 1.0 ? a : b;
  }
  if (code == 4) {
    float zf = 1.0 + p * 0.6;
    float zt = 1.6 - p * 0.6;
    vec4 a = texture(uFrom, (uv - 0.5) / zf + 0.5);
    vec4 b = texture(uTo, (uv - 0.5) / zt + 0.5);
    return mix(a, b, smoothstep(0.35, 0.65, p));
  }
  if (code == 5) return uv.x < 1.0 - p ? tFrom(uv + vec2(p, 0.0)) : tTo(uv - vec2(1.0 - p, 0.0));
  if (code == 6) return uv.x > p ? tFrom(uv - vec2(p, 0.0)) : tTo(uv + vec2(1.0 - p, 0.0));
  // Texture space has y up, so "slide up" moves the old frame towards larger y.
  if (code == 7) return uv.y > p ? tFrom(uv - vec2(0.0, p)) : tTo(uv + vec2(0.0, 1.0 - p));
  if (code == 8) return uv.y < 1.0 - p ? tFrom(uv + vec2(0.0, p)) : tTo(uv - vec2(0.0, 1.0 - p));
  if (code == 9) return mix(tFrom(uv), tTo(uv), smoothstep(1.0 - p * 1.1, 1.1 - p * 1.1, uv.x));
  if (code == 10) return mix(tFrom(uv), tTo(uv), 1.0 - smoothstep(p * 1.1 - 0.1, p * 1.1, uv.x));
  if (code == 11) {
    vec2 d = (uv - 0.5) * vec2(uAspect, 1.0);
    float r = p * length(vec2(uAspect, 1.0)) * 0.5;
    return mix(tTo(uv), tFrom(uv), smoothstep(r - 0.02, r + 0.02, length(d)));
  }
  return mix(tFrom(uv), tTo(uv), p);
}
`;
