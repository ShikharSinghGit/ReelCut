import { GRADE_GLSL, gradeToArray, GRADE_KEYS, IDENTITY_GRADE, NEUTRAL_FX, TRANSITION_GLSL, type EffectUniforms, type GradeParams } from '@reelai/effects-library';
import type { StickerLayer } from './stickers';
import type { TextLayer } from './text';
import type { BlendMode } from '@reelai/shared-types';
import type { Compositor, FrameSource } from './compositor';
import type { FrameDescription, LayerTransform, MediaLayer } from './frame';
import { sourceSize } from './source';
import { drawSticker, stickerSignature } from './stickers';
import { drawText, textSignature } from './text';

const IDENTITY_TRANSFORM: LayerTransform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } };

const VERTEX = /* glsl */ `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const HASH = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

/**
 * Draws one source into the output frame: cover-fit, transform, crop, then
 * glitch, RGB split, blur, glow, grade and flash. Pixels outside the source
 * are transparent.
 */
const LAYER_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec2 uSrcSize;
uniform vec2 uOutSize;
uniform vec2 uOffset;
uniform float uScale;
uniform float uRotation;
uniform vec4 uCrop;
uniform float uOpacity;
uniform float uRgbSplit;
uniform float uBlur;
uniform float uGlitch;
uniform float uGlow;
uniform float uFlash;
uniform float uTime;
${HASH}
${GRADE_GLSL}

vec4 blurAt(vec2 uv, float radius) {
  vec4 acc = vec4(0.0);
  vec2 step = vec2(radius, radius * uSrcSize.x / uSrcSize.y) / 2.0;
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) acc += texture(uSource, uv + vec2(float(i), float(j)) * step);
  return acc / 25.0;
}

void main() {
  vec2 q = (vUv - 0.5 - uOffset) * uOutSize;
  float c = cos(uRotation);
  float s = sin(uRotation);
  q = mat2(c, s, -s, c) * q;
  q /= uScale;
  float cover = max(uOutSize.x / uSrcSize.x, uOutSize.y / uSrcSize.y);
  vec2 uv = q / (cover * uSrcSize) + 0.5;
  if (uv.x < uCrop.w || uv.x > 1.0 - uCrop.y || uv.y < uCrop.z || uv.y > 1.0 - uCrop.x) { outColor = vec4(0.0); return; }

  if (uGlitch > 0.0) {
    float band = floor(uv.y * 24.0) + floor(uTime * 12.0) * 7.0;
    if (hash(vec2(band, 1.7)) > 1.0 - 0.45 * uGlitch) uv.x += (hash(vec2(band, 9.1)) - 0.5) * 0.12 * uGlitch;
  }
  vec4 color;
  if (uBlur > 0.0) color = blurAt(uv, uBlur);
  else color = texture(uSource, uv);
  if (uRgbSplit > 0.0) {
    color.r = texture(uSource, uv + vec2(uRgbSplit, 0.0)).r;
    color.b = texture(uSource, uv - vec2(uRgbSplit, 0.0)).b;
  }
  if (uGlow > 0.0) {
    vec3 halo = blurAt(uv, 0.02).rgb;
    color.rgb += uGlow * max(halo - 0.45, 0.0) * 1.4;
  }
  float noise = hash(gl_FragCoord.xy + floor(uTime * 24.0) * 13.0);
  color.rgb = applyGrade(color.rgb, vUv, noise);
  color.rgb = mix(color.rgb, vec3(1.0), uFlash);
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  // Source alpha matters for text and other transparent sources; video is opaque.
  outColor = vec4(color.rgb, inside * uOpacity * color.a);
}`;

/** Blends a layer onto the frame below it. */
const COMPOSITE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uBase;
uniform sampler2D uLayer;
uniform int uMode;

vec3 blendColor(vec3 b, vec3 l) {
  if (uMode == 1) return b * l;
  if (uMode == 2) return 1.0 - (1.0 - b) * (1.0 - l);
  if (uMode == 3) return mix(2.0 * b * l, 1.0 - 2.0 * (1.0 - b) * (1.0 - l), step(0.5, b));
  if (uMode == 4) return max(b, l);
  if (uMode == 5) return min(b, l);
  if (uMode == 6) return min(b + l, 1.0);
  return l;
}

void main() {
  vec4 base = texture(uBase, vUv);
  vec4 layer = texture(uLayer, vUv);
  outColor = vec4(mix(base.rgb, blendColor(base.rgb, layer.rgb), layer.a), 1.0);
}`;

const TRANSITION_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform int uCode;
uniform float uProgress;
${TRANSITION_GLSL}
void main() { outColor = applyTransition(uCode, uProgress, vUv); }`;

const COPY_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() { outColor = vec4(texture(uSource, vUv).rgb, 1.0); }`;

const BLEND_CODES: Record<BlendMode, number> = { normal: 0, multiply: 1, screen: 2, overlay: 3, lighten: 4, darken: 5, add: 6 };

interface Program {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader failed to compile: ${log}`);
  }
  return shader;
}

/**
 * The WebGL2 compositor. Each layer is drawn into its own texture with the
 * layer shader, transitions mix two such textures, and the result is blended
 * onto an accumulation buffer (ping-pong between two textures) with the
 * layer's blend mode. Adjustment layers re-run the layer shader over the
 * accumulated frame. The final frame is copied to the canvas.
 *
 * The same class renders into an OffscreenCanvas, so the export can use it
 * with VideoFrames as sources.
 */
export class WebGLCompositor implements Compositor {
  readonly kind = 'webgl2' as const;
  private gl: WebGL2RenderingContext;
  private layer!: Program;
  private composite!: Program;
  private transition!: Program;
  private copy!: Program;
  private quad!: WebGLVertexArrayObject;
  private targets: Target[] = [];
  private sourceTextures = new Map<string, WebGLTexture>();
  private width = 0;
  private height = 0;
  private lost = false;
  private readonly gradeBuffer = new Float32Array(GRADE_KEYS.length);

  constructor(private readonly canvas: HTMLCanvasElement | OffscreenCanvas, gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.init();
    if ('addEventListener' in canvas) {
      canvas.addEventListener('webglcontextlost', this.onLost as EventListener);
      canvas.addEventListener('webglcontextrestored', this.onRestored as EventListener);
    }
  }

  static create(canvas: HTMLCanvasElement | OffscreenCanvas): WebGLCompositor | null {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) return null;
    try {
      return new WebGLCompositor(canvas, gl);
    } catch {
      return null;
    }
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
  };

  private onRestored = () => {
    this.lost = false;
    this.sourceTextures.clear();
    this.textCache.clear();
    this.targets = [];
    this.init();
    this.resize(this.width, this.height);
  };

  private program(fragment: string, names: string[]): Program {
    const gl = this.gl;
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Program failed to link: ${gl.getProgramInfoLog(program)}`);
    return { program, uniforms: new Map(names.map((n) => [n, gl.getUniformLocation(program, n)])) };
  }

  private init(): void {
    const gl = this.gl;
    this.layer = this.program(LAYER_FRAGMENT, [
      'uSource', 'uSrcSize', 'uOutSize', 'uOffset', 'uScale', 'uRotation', 'uCrop', 'uOpacity', 'uRgbSplit', 'uBlur', 'uGlitch', 'uGlow', 'uFlash', 'uTime', 'uGrade',
    ]);
    this.composite = this.program(COMPOSITE_FRAGMENT, ['uBase', 'uLayer', 'uMode']);
    this.transition = this.program(TRANSITION_FRAGMENT, ['uFrom', 'uTo', 'uCode', 'uProgress', 'uAspect']);
    this.copy = this.program(COPY_FRAGMENT, ['uSource']);
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }

  private texture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  resize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (w === this.canvas.width && h === this.canvas.height && this.targets.length) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.width = w;
    this.height = h;
    const gl = this.gl;
    for (const t of this.targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.fbo);
    }
    // 0, 1: accumulation ping-pong. 2: layer. 3, 4: transition inputs.
    this.targets = Array.from({ length: 5 }, () => {
      const texture = this.texture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, fbo };
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private bindTarget(target: Target | null): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
  }

  private clear(target: Target, opaque: boolean): void {
    const gl = this.gl;
    this.bindTarget(target);
    gl.clearColor(0, 0, 0, opaque ? 1 : 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private draw(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bindTexture(unit: number, texture: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  private upload(key: string, source: FrameSource): WebGLTexture {
    const gl = this.gl;
    let tex = this.sourceTextures.get(key);
    if (!tex) {
      tex = this.texture();
      this.sourceTextures.set(key, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return tex;
  }

  /** Draws a source (or the accumulated frame) through the layer shader into a target. */
  private drawLayer(target: Target, texture: WebGLTexture, srcW: number, srcH: number, frame: FrameDescription, t: LayerTransform, grade: GradeParams, fx: EffectUniforms): void {
    const gl = this.gl;
    const u = this.layer.uniforms;
    this.clear(target, false);
    gl.useProgram(this.layer.program);
    this.bindTexture(0, texture);
    gl.uniform1i(u.get('uSource')!, 0);
    gl.uniform2f(u.get('uSrcSize')!, srcW, srcH);
    gl.uniform2f(u.get('uOutSize')!, this.width, this.height);
    // Transform offsets are in output pixels with +y down; texture space has +y up.
    gl.uniform2f(u.get('uOffset')!, t.x / frame.width + fx.offsetX, -(t.y / frame.height + fx.offsetY));
    gl.uniform1f(u.get('uScale')!, Math.max(0.01, t.scale * fx.zoom));
    gl.uniform1f(u.get('uRotation')!, (t.rotation * Math.PI) / 180);
    gl.uniform4f(u.get('uCrop')!, t.crop.top, t.crop.right, t.crop.bottom, t.crop.left);
    gl.uniform1f(u.get('uOpacity')!, t.opacity);
    gl.uniform1f(u.get('uRgbSplit')!, fx.rgbSplit);
    gl.uniform1f(u.get('uBlur')!, fx.blur);
    gl.uniform1f(u.get('uGlitch')!, fx.glitch);
    gl.uniform1f(u.get('uGlow')!, fx.glow);
    gl.uniform1f(u.get('uFlash')!, Math.min(1, fx.flash));
    gl.uniform1f(u.get('uTime')!, fx.time);
    gl.uniform1fv(u.get('uGrade')!, gradeToArray(grade, this.gradeBuffer));
    this.draw();
  }

  private mediaLayer(target: Target, frame: FrameDescription, layer: MediaLayer, sources: (key: string) => FrameSource | null): boolean {
    const source = sources(layer.key);
    const size = source ? sourceSize(source) : null;
    if (!source || !size) return false;
    const tex = this.upload(layer.key, source);
    this.drawLayer(target, tex, size.width, size.height, frame, layer.transform, layer.grade, layer.fx);
    return true;
  }

  private compositeOnto(accum: number, layer: Target, mode: BlendMode): number {
    const gl = this.gl;
    const out = 1 - accum;
    this.bindTarget(this.targets[out]!);
    gl.useProgram(this.composite.program);
    this.bindTexture(0, this.targets[accum]!.texture);
    this.bindTexture(1, layer.texture);
    gl.uniform1i(this.composite.uniforms.get('uBase')!, 0);
    gl.uniform1i(this.composite.uniforms.get('uLayer')!, 1);
    gl.uniform1i(this.composite.uniforms.get('uMode')!, BLEND_CODES[mode] ?? 0);
    this.draw();
    return out;
  }

  render(frame: FrameDescription, sources: (key: string) => FrameSource | null): void {
    if (this.lost || this.gl.isContextLost() || !this.targets.length) return;
    const gl = this.gl;
    const [, , layerTarget, fromTarget, toTarget] = this.targets as [Target, Target, Target, Target, Target];
    let accum = 0;
    this.clear(this.targets[0]!, true);
    const layers = frame.layers;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i]!;
      if (layer.kind === 'media') {
        if (this.mediaLayer(layerTarget, frame, layer, sources)) accum = this.compositeOnto(accum, layerTarget, layer.blend);
      } else if (layer.kind === 'transition') {
        const hasFrom = this.mediaLayer(fromTarget, frame, layer.from, sources);
        const hasTo = this.mediaLayer(toTarget, frame, layer.to, sources);
        if (!hasFrom) this.clear(fromTarget, true);
        if (!hasTo) this.clear(toTarget, true);
        if (!hasFrom && !hasTo) continue;
        this.bindTarget(layerTarget);
        gl.useProgram(this.transition.program);
        this.bindTexture(0, fromTarget.texture);
        this.bindTexture(1, toTarget.texture);
        gl.uniform1i(this.transition.uniforms.get('uFrom')!, 0);
        gl.uniform1i(this.transition.uniforms.get('uTo')!, 1);
        gl.uniform1i(this.transition.uniforms.get('uCode')!, layer.code);
        gl.uniform1f(this.transition.uniforms.get('uProgress')!, layer.progress);
        gl.uniform1f(this.transition.uniforms.get('uAspect')!, this.width / this.height);
        this.draw();
        accum = this.compositeOnto(accum, layerTarget, layer.blend);
      } else if (layer.kind === 'text' || layer.kind === 'sticker') {
        // Consecutive text and sticker layers share one Canvas2D texture: one upload a frame, not one per layer.
        const run: (typeof layer)[] = [layer];
        while (i + 1 < layers.length && (layers[i + 1]!.kind === 'text' || layers[i + 1]!.kind === 'sticker')) run.push(layers[++i] as typeof layer);
        const tex = this.overlayTexture(run, frame);
        if (!tex) continue;
        this.drawLayer(layerTarget, tex, this.width, this.height, frame, IDENTITY_TRANSFORM, IDENTITY_GRADE, NEUTRAL_FX);
        accum = this.compositeOnto(accum, layerTarget, 'normal');
      } else {
        const identity: LayerTransform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } };
        this.drawLayer(layerTarget, this.targets[accum]!.texture, this.width, this.height, frame, identity, layer.grade, layer.fx);
        accum = this.compositeOnto(accum, layerTarget, 'normal');
      }
    }
    this.bindTarget(null);
    gl.useProgram(this.copy.program);
    this.bindTexture(0, this.targets[accum]!.texture);
    gl.uniform1i(this.copy.uniforms.get('uSource')!, 0);
    this.draw();
  }

  private textCanvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  private textCache = new Map<string, { signature: string; texture: WebGLTexture }>();

  /** Draws text and stickers with Canvas2D into a frame-sized texture, redrawing only when they change. */
  private overlayTexture(run: (TextLayer | StickerLayer)[], frame: FrameDescription): WebGLTexture | null {
    const key = run.map((l) => l.key).join('+');
    const signature = run.map((l) => (l.kind === 'text' ? textSignature(l, this.width, this.height) : stickerSignature(l, this.width, this.height))).join('#');
    const cached = this.textCache.get(key);
    if (cached && cached.signature === signature) return cached.texture;
    if (!this.textCanvas) this.textCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(this.width, this.height) : document.createElement('canvas');
    const canvas = this.textCanvas;
    if (canvas.width !== this.width || canvas.height !== this.height) {
      canvas.width = this.width;
      canvas.height = this.height;
    }
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.clearRect(0, 0, this.width, this.height);
    const scale = this.height / frame.height;
    for (const l of run) {
      if (l.kind === 'text') drawText(ctx, l, this.width, this.height, scale);
      else drawSticker(ctx, l, this.width, this.height, scale);
    }
    const gl = this.gl;
    const texture = cached?.texture ?? this.texture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    // Keep the cache small: runs change keys as clips come and go.
    if (!cached && this.textCache.size > 24) {
      for (const [k, v] of this.textCache) {
        if (k === key) continue;
        gl.deleteTexture(v.texture);
        this.textCache.delete(k);
        if (this.textCache.size <= 12) break;
      }
    }
    this.textCache.set(key, { signature, texture });
    return texture;
  }

  /** Frees textures of sources that are no longer used. */
  releaseSources(keep: ReadonlySet<string>): void {
    for (const [key, tex] of this.sourceTextures) {
      if (keep.has(key)) continue;
      this.gl.deleteTexture(tex);
      this.sourceTextures.delete(key);
    }
  }

  destroy(): void {
    if ('removeEventListener' in this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onLost as EventListener);
      this.canvas.removeEventListener('webglcontextrestored', this.onRestored as EventListener);
    }
    const gl = this.gl;
    for (const tex of this.sourceTextures.values()) gl.deleteTexture(tex);
    for (const { texture } of this.textCache.values()) gl.deleteTexture(texture);
    this.textCache.clear();
    for (const t of this.targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.fbo);
    }
    this.sourceTextures.clear();
    this.targets = [];
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
