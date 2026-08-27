function createEffect(canvas, C) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, desynchronized: true, powerPreference: 'high-performance' });

  // ==================== scale: the pal multiplied, five ways ====================
  // One primitive — a rounded card with the pal in it, in a colourway — and one
  // instanced draw per frame. The mode picks how the cards multiply:
  //   warhol   1 → 4 → 16 → 64, recoloured on every split, then the camera dives
  //            into the card under the cursor and that card is the next master
  //   formats  a square master fans out into story / portrait / square / wide,
  //            variants stack behind each, then everything folds back
  //   wall     a screen wall that switches on and pulls back, then keeps re-tuning
  //   mosaic   tiny pals tile into one big pal; pull back and it is a tile of a
  //            bigger one (each finished level is rendered once and reused)
  //   feed     scroll columns that multiply, each at its own pace; a pointer on a
  //            column slows it like a finger on glass
  // The pal is analytic: body = circle ∪ rounded box in unit space, eyes / smile /
  // highlight rasterised once from the SVG paths into a mask texture.

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const eo3 = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const eio3 = t => { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  const eob = t => { t = clamp(t, 0, 1); const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
  const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const h2 = (i, j) => hash(i * 37.7 + j * 101.3 + 0.5);
  const hexCache = new Map();
  const hex = h => { let v = hexCache.get(h); if (!v) { v = /^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) : [0, 0, 0]; hexCache.set(h, v); } return v; };
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const WHITE = [1, 1, 1];

  // ---- the mascot (pal-standard.svg): body, eyes, smile, smile highlight; 2400-unit box ----
  const PAL = {
    body: ['M0 998C0 446.82 446.82 0 998 0C1549.18 0 1996 446.82 1996 998V1714.53C1996 1869.98 1869.98 1996 1714.53 1996H281.465C126.016 1996 0 1869.98 0 1714.53V998Z', 202, 202],
    eye1: ['M750.604 888.966L784.4 940.523C830.18 1010.36 750.768 1094.38 678.451 1052.63C513.631 957.473 457.149 746.695 552.317 581.859C593.963 509.727 704.423 542.407 700.111 625.585L696.772 689.985C693.125 760.348 711.98 830.043 750.604 888.966Z', 202, 361],
    eye2: ['M412.168 979.695L445.383 1030.92C490.376 1100.3 411.246 1184.49 339.811 1143.24C177 1049.24 122.149 839.407 217.317 674.571C258.962 602.439 368.239 634.437 363.528 717.384L359.88 781.605C355.894 851.773 374.208 921.156 412.168 979.695Z', 202, 361],
    mouth: ['M409.173 773.183L286.996 835.116C121.496 919.011 180.895 1170.01 366.233 1170.01C788.647 1170.01 1131.12 825.667 1131.12 400.893C1131.12 215.01 882.537 154.916 798.517 320.487L733.466 448.679C662.391 588.741 548.805 702.401 409.173 773.183Z', 518, 859],
    hi: ['M870.737 389.282C933.168 425.328 954.559 505.165 918.514 567.597C882.468 630.028 802.63 651.419 740.199 615.374L657.885 567.841C686.64 530.821 712.012 490.97 733.47 448.684L787.867 341.451L870.737 389.282Z', 518, 859],
  };
  const P2D = {}; for (const k in PAL) P2D[k] = new Path2D(PAL[k][0]);

  // face masks: R eyes, G smile, B highlight — on opaque black so the edges stay coverage, not colour
  function faceTexture() {
    const S = 1024, cv = document.createElement('canvas'); cv.width = cv.height = S;
    const g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.globalCompositeOperation = 'lighter';
    g.scale(S / 2400, S / 2400);
    const part = (k, col) => { g.save(); g.translate(PAL[k][1], PAL[k][2]); g.fillStyle = col; g.fill(P2D[k]); g.restore(); };
    part('eye1', '#f00'); part('eye2', '#f00'); part('mouth', '#0f0'); part('hi', '#00f');
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  // point classification in the 2400 box: -1 outside, 0 body, 1 feature, 2 highlight
  let cls2d = null;
  function classify(x, y) {
    if (!cls2d) cls2d = document.createElement('canvas').getContext('2d');
    const inP = k => cls2d.isPointInPath(P2D[k], x - PAL[k][1], y - PAL[k][2]);
    if (!inP('body')) return -1; if (inP('hi')) return 2; if (inP('eye1') || inP('eye2') || inP('mouth')) return 1; return 0;
  }

  // ==================== one instanced program: card / pal / rendered level / glyph ====================
  const VS = `#version 300 es
  layout(location=0) in vec2 aCorner;
  layout(location=1) in vec4 aRect;   // x y w h, css px, top-left
  layout(location=2) in vec3 aColA;   // card fill · pal body · glyph tint
  layout(location=3) in vec3 aColB;   // card stroke · pal features
  layout(location=4) in vec3 aColC;   // pal highlight
  layout(location=5) in vec4 aMisc;   // kind, corner radius, blink, alpha
  layout(location=6) in vec4 aExtra;  // card: stroke width · pal: rotation, squash · level: slot in w · glyph: uv rect
  uniform vec2 uRes; uniform float uFlip;
  out vec2 vUv; out vec2 vSize; flat out vec3 vA; flat out vec3 vB; flat out vec3 vC; flat out vec4 vMisc; flat out vec4 vExtra;
  void main() {
    vec2 c = aRect.xy + aRect.zw * 0.5; vec2 off = aCorner * aRect.zw;
    if (aMisc.x > 0.5 && aMisc.x < 1.5) {
      off *= vec2(1.0 + aExtra.y, 1.0 - aExtra.y);
      float cs = cos(aExtra.x), sn = sin(aExtra.x); off = vec2(off.x * cs - off.y * sn, off.x * sn + off.y * cs);
    }
    vec2 p = c + off;
    gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, (1.0 - p.y / uRes.y * 2.0) * uFlip, 0.0, 1.0);
    vUv = aCorner + 0.5; vSize = aRect.zw; vA = aColA; vB = aColB; vC = aColC; vMisc = aMisc; vExtra = aExtra;
  }`;
  const FS = `#version 300 es
  precision highp float;
  in vec2 vUv; in vec2 vSize; flat in vec3 vA; flat in vec3 vB; flat in vec3 vC; flat in vec4 vMisc; flat in vec4 vExtra;
  uniform sampler2D uFace, uLabel, uTex0, uTex1, uTex2;
  out vec4 o;
  float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
  void main() {
    float kind = vMisc.x; vec3 col; float a;
    if (kind < 0.5) {
      vec2 p = (vUv - 0.5) * vSize; float r = min(vMisc.y, min(vSize.x, vSize.y) * 0.5);
      float d = rbox(p, vSize * 0.5, r); float w = fwidth(d);
      a = 1.0 - smoothstep(-w, w, d); col = vA;
      float sw = vExtra.x;
      if (sw > 0.0) { float band = 1.0 - smoothstep(sw * 0.5 - w, sw * 0.5 + w, abs(d + sw * 0.5)); col = mix(col, vB, band); }
    } else if (kind < 1.5) {
      // body: circle (top) ∪ rounded box (bottom) in unit space; the pal box is 2400 units, the body 1996
      vec2 p = (vUv - 0.5) * 2.4048;
      float d = min(length(p) - 1.0, rbox(p - vec2(0.0, 0.5), vec2(1.0, 0.5), 0.282)); float w = fwidth(d);
      a = 1.0 - smoothstep(-w, w, d);
      // blink squashes the eye band toward its centre line
      float k = 1.0 - vMisc.z * 0.92; float ec = 0.51, eh = 0.14;
      float ve = ec + (vUv.y - ec) / max(k, 0.02);
      float eyes = texture(uFace, vec2(vUv.x, ve)).r * step(abs(vUv.y - ec), eh * k);
      vec4 f = texture(uFace, vUv);
      col = mix(vA, vB, max(eyes, f.g)); col = mix(col, vC, f.b);
    } else if (kind < 2.5) {
      vec4 t = vExtra.w < 0.5 ? texture(uTex0, vUv) : vExtra.w < 1.5 ? texture(uTex1, vUv) : texture(uTex2, vUv);
      col = t.rgb / max(t.a, 1e-4); a = t.a;
    } else {
      vec4 t = texture(uLabel, vExtra.xy + vUv * vExtra.zw); col = vA; a = t.a;
    }
    o = vec4(col, a * vMisc.w);
  }`;
  const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
  const prog = gl.createProgram(); gl.attachShader(prog, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const U = n => gl.getUniformLocation(prog, n);
  gl.uniform1i(U('uFace'), 0); gl.uniform1i(U('uLabel'), 1); gl.uniform1i(U('uTex0'), 2); gl.uniform1i(U('uTex1'), 3); gl.uniform1i(U('uTex2'), 4);

  const STRIDE = 21, MAX = 8192; const data = new Float32Array(MAX * STRIDE); let n = 0;
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const cb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  [[1, 4, 0], [2, 3, 4], [3, 3, 7], [4, 3, 10], [5, 4, 13], [6, 4, 17]].forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off * 4); gl.vertexAttribDivisor(loc, 1); });
  gl.bindVertexArray(null);
  const faceTex = faceTexture();
  const ZERO = [0, 0, 0];
  function put(x, y, w, h, A, B, Cc, kind, radius, blink, alpha, e0, e1, e2, e3) {
    if (n >= MAX || alpha <= 0.002) return;
    let o = n++ * STRIDE;
    data[o++] = x; data[o++] = y; data[o++] = w; data[o++] = h;
    data[o++] = A[0]; data[o++] = A[1]; data[o++] = A[2]; data[o++] = B[0]; data[o++] = B[1]; data[o++] = B[2]; data[o++] = Cc[0]; data[o++] = Cc[1]; data[o++] = Cc[2];
    data[o++] = kind; data[o++] = radius; data[o++] = blink; data[o++] = alpha; data[o++] = e0; data[o++] = e1; data[o++] = e2; data[o++] = e3;
  }
  const card = (x, y, w, h, fill, r, alpha, stroke, sw) => put(x, y, w, h, fill, stroke || ZERO, ZERO, 0, r, 0, alpha == null ? 1 : alpha, sw || 0, 0, 0, 0);
  const palRaw = (cx, cy, size, cw, blink, alpha, rot, squash) => put(cx - size / 2, cy - size / 2, size, size, cw.body, cw.face, cw.hi, 1, 0, blink, alpha, rot, squash, 0, 0);
  const level = (x, y, w, h, slot, alpha) => put(x, y, w, h, ZERO, ZERO, ZERO, 2, 0, 0, alpha, 0, 0, 0, slot);
  const glyph = (x, y, w, h, uv, col, alpha) => put(x, y, w, h, col, ZERO, ZERO, 3, 0, 0, alpha, uv[0], uv[1], uv[2], uv[3]);

  function flush(res, flip) {
    if (!n) return;
    gl.useProgram(prog); gl.uniform2f(U('uRes'), res[0], res[1]); gl.uniform1f(U('uFlip'), flip);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, faceTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, labelTex || faceTex);
    for (let i = 0; i < 3; i++) { gl.activeTexture(gl.TEXTURE2 + i); gl.bindTexture(gl.TEXTURE_2D, fboSet ? fboSet[cur][i].tex : faceTex); }
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, n * STRIDE));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); gl.bindVertexArray(null); n = 0;
  }

  // ==================== colourways, clock, pointer ====================
  // 0 is the brand pal on its card; 1–4 are campaign colourways (card + pal, features take the card colour)
  const CW = [];
  function colourways() {
    const green = hex(C.green), feat = hex(C.feature);
    CW[0] = { tile: hex(C.paper), body: green, face: feat, hi: mix(green, WHITE, 0.92) };
    for (let i = 1; i <= 4; i++) { const t = hex(C['frame' + i]), b = hex(C['pal' + i]); CW[i] = { tile: t, body: b, face: t, hi: mix(b, WHITE, 0.92) }; }
    CW.dark = { tile: feat, body: feat, face: green, hi: mix(feat, WHITE, 0.6) };
    const mint = mix(green, WHITE, 0.9); CW.mint = { tile: mint, body: mint, face: feat, hi: WHITE };
  }
  const V = () => clamp(Math.round(C.variety), 1, 5);
  const cwOf = i => CW[((i % V()) + V()) % V()];
  let W = 1, H = 1, dpr = 1, TT = 0;
  const ptr = { x: 0, y: 0, on: false, sx: 0, sy: 0, k: 0 };
  const blinkAt = seed => { if (!C.blink) return 0; const p = (TT + seed * 3.3) % 3.3; return p < 0.16 ? Math.sin(p / 0.16 * Math.PI) : 0; };
  const near = (x, y) => { if (!ptr.on) return 0; const d = Math.hypot(x - ptr.sx, y - ptr.sy) / Math.max(C.reach, 1); return d < 1 ? (1 - d) * (1 - d) : 0; };
  // the pal on a card: idle bob, blink, a lean toward the pointer, a lift when it is near
  function pal(cx, cy, size, cw, seed, alpha, extraScale) {
    const f = near(cx, cy);
    size *= (1 + 0.12 * C.lift * f) * (extraScale || 1);
    cy += Math.sin(TT * 2.4 + seed * TAU) * size * 0.03 * C.bob;
    const rot = ptr.on ? clamp((ptr.sx - cx) / Math.max(W, 1), -1, 1) * 0.12 * C.look * (0.35 + 0.65 * f) : 0;
    palRaw(cx, cy, size, cw, blinkAt(seed), alpha == null ? 1 : alpha, rot, 0);
  }
  const bright = (col, f) => f > 0 ? mix(col, WHITE, 0.12 * C.lift * f) : col;

  // ==================== label atlas (formats): system mono, rasterised once per size / colour ====================
  const LABELS = ['9:16', '4:5', '1:1', '16:9', '1.91:1'];
  let labelTex = null, labelSig = '', labelUV = [], labelPx = [];
  function labels() {
    const px = Math.round(10 * dpr); const sig = px + '|' + C.line; if (sig === labelSig) return;
    labelSig = sig; const cv = document.createElement('canvas'); const g = cv.getContext('2d');
    g.font = `500 ${px}px ui-monospace, Menlo, Consolas, monospace`;
    const ws = LABELS.map(l => Math.ceil(g.measureText(l).width) + 4); const lh = Math.ceil(px * 1.3);
    cv.width = Math.max(...ws); cv.height = lh * LABELS.length;
    g.font = `500 ${px}px ui-monospace, Menlo, Consolas, monospace`; g.textBaseline = 'middle'; g.fillStyle = C.line;
    labelUV = []; labelPx = [];
    LABELS.forEach((l, i) => { g.fillText(l, 2, i * lh + lh / 2); labelUV.push([0, i * lh / cv.height, ws[i] / cv.width, lh / cv.height]); labelPx.push([ws[i] / dpr, lh / dpr]); });
    if (!labelTex) labelTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, labelTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ==================== rendered levels (mosaic): two sets of three variant textures, ping-ponged ====================
  const FBO_S = 768; let fboSet = null, cur = 0;
  function makeFbo() {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, FBO_S, FBO_S, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb };
  }
  const ensureFbos = () => { if (!fboSet) fboSet = [[makeFbo(), makeFbo(), makeFbo()], [makeFbo(), makeFbo(), makeFbo()]]; };

  // ==================== modes ====================
  const MODES = ['warhol', 'formats', 'wall', 'mosaic', 'feed'];

  // ---- warhol: split, recolour, dive ----
  const warhol = {
    reset() { this.n = 0; this.ph = 0; this.t = 0; this.root = { cw: 0, seed: 0.37 }; this.tgt = [0, 0]; },
    cell(nl, i, j) {
      let cw = this.root.cw, seed = this.root.seed;
      for (let l = 1; l <= nl; l++) { const q = ((i >> (nl - l)) & 1) * 2 + ((j >> (nl - l)) & 1); cw = (cw + 1 + (q + Math.floor(hash(seed * 7.7) * 4)) % 4) % 5; seed = hash(seed * 97.3 + q * 13.1 + l); }
      return [cw, seed];
    },
    area() { const M = C.margin; return { x: M, y: M, w: Math.max(1, W - 2 * M), h: Math.max(1, H - 2 * M) }; },
    step(dt) {
      this.t += dt; const D = clamp(Math.round(C.depth), 1, 4);
      if (this.ph === 0) { if (this.t >= (this.n >= D ? C.hold * 1.6 : C.hold)) { this.t = 0; if (this.n >= D) { this.ph = 2; this.pick(D); } else this.ph = 1; } }
      else if (this.ph === 1) { if (this.t >= C.splitTime) { this.t = 0; this.n = Math.min(this.n + 1, D); this.ph = 0; } }
      else if (this.t >= C.diveTime) { const [cw, seed] = this.cell(D, this.tgt[0], this.tgt[1]); this.root = { cw, seed }; this.n = 0; this.t = 0; this.ph = 0; }
      if (this.n > D) { this.n = D; this.ph = 0; }
    },
    pick(D) {
      const N = 1 << D, A = this.area();
      if (ptr.on) this.tgt = [clamp(Math.floor((ptr.sx - A.x) / A.w * N), 0, N - 1), clamp(Math.floor((ptr.sy - A.y) / A.h * N), 0, N - 1)];
      else this.tgt = [Math.floor(hash(TT * 3.1) * N), Math.floor(hash(TT * 7.7 + 1) * N)];
    },
    draw() {
      const A = this.area(), D = clamp(Math.round(C.depth), 1, 4), N = 1 << this.n;
      const p = this.ph === 1 ? eio3(this.t / Math.max(C.splitTime, 1e-3)) : 0;
      let z = 1, fx = 0, fy = 0;
      if (this.ph === 2) { const ND = 1 << D; const e = eio3(this.t / Math.max(C.diveTime, 1e-3)); z = 1 + (ND - 1) * e; fx = ND > 1 ? this.tgt[0] / (ND - 1) : 0; fy = ND > 1 ? this.tgt[1] / (ND - 1) : 0; }
      const draw = (x0, y0, x1, y1, cw, seed) => {
        const sx0 = A.x + (fx + (x0 - fx) * z) * A.w, sx1 = A.x + (fx + (x1 - fx) * z) * A.w, sy0 = A.y + (fy + (y0 - fy) * z) * A.h, sy1 = A.y + (fy + (y1 - fy) * z) * A.h;
        if (sx1 < -2 || sy1 < -2 || sx0 > W + 2 || sy0 > H + 2) return;
        const w0 = sx1 - sx0, h0 = sy1 - sy0; const ins = Math.min(w0, h0) * C.gap; const w = w0 - 2 * ins, h = h0 - 2 * ins; if (w < 1 || h < 1) return;
        const c = cwOf(cw); const cx = sx0 + ins + w / 2, cy = sy0 + ins + h / 2; const f = near(cx, cy);
        card(sx0 + ins, sy0 + ins, w, h, bright(c.tile, f), C.corner * Math.min(w, h), 1, C.hairline ? hex(C.line) : null, C.hairline ? 1 : 0);
        pal(cx, cy, Math.min(w, h) * C.palSize, c, seed);
      };
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const x0 = i / N, x1 = (i + 1) / N, y0 = j / N, y1 = (j + 1) / N;
        if (p <= 0) { const [cw, seed] = this.cell(this.n, i, j); draw(x0, y0, x1, y1, cw, seed); continue; }
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
          const [cw, seed] = this.cell(this.n + 1, i * 2 + a, j * 2 + b);
          const cx0 = lerp(x0, x0 + a / (2 * N), p), cy0 = lerp(y0, y0 + b / (2 * N), p), cw2 = lerp(1 / N, 1 / (2 * N), p);
          draw(cx0, cy0, cx0 + cw2, cy0 + cw2, cw, seed);
        }
      }
    },
  };
  // ---- formats: master → shelf → variants → fold ----
  const formats = {
    reset() { this.t = 0; this.cycle = 0; },
    list() {
      const out = []; if (C.fStory) out.push(0); if (C.fPortrait) out.push(1); if (C.fSquare) out.push(2); if (C.fWide) out.push(3); if (C.fBanner) out.push(4);
      return out.length ? out : [2];
    },
    plan() {
      const hold = Math.max(C.fHold, 0.1);
      return [['master', hold], ['fan', 1.3], ['labels', 0.5], ['stack', 1.4], ['hold', hold * 1.5], ['unstack', 0.8], ['fold', 1.0]];
    },
    step(dt) { this.t += dt; const total = this.plan().reduce((s, p) => s + p[1], 0); if (this.t >= total) { this.t -= total; this.cycle++; } },
    draw() {
      labels();
      const ASP = [9 / 16, 0.8, 1, 16 / 9, 1.91]; const ids = this.list(); const plan = this.plan();
      let t = this.t, ph = 0, q = 0; for (let i = 0; i < plan.length; i++) { if (t < plan[i][1]) { ph = i; q = t / plan[i][1]; break; } t -= plan[i][1]; ph = i; q = 1; }
      const fanE = ph < 1 ? 0 : ph === 1 ? q : ph < 6 ? 1 : 1 - q;
      const stackE = ph < 3 ? 0 : ph === 3 ? q : ph < 5 ? 1 : ph === 5 ? 1 - q : 0;
      const labA = ph < 2 ? 0 : ph === 2 ? eo3(q) : ph < 6 ? 1 : 1 - eo3(q);
      const gap = W * 0.04, avail = W * C.shelf - gap * (ids.length - 1);
      let k = avail / ids.reduce((s, i) => s + Math.sqrt(ASP[i]), 0); k = Math.min(k, H * 0.5 * Math.sqrt(Math.min(...ids.map(i => ASP[i]))));
      const ws = ids.map(i => Math.sqrt(ASP[i]) * k), hs = ids.map(i => k / Math.sqrt(ASP[i]));
      const rowW = ws.reduce((s, w) => s + w, 0) + gap * (ids.length - 1), maxH = Math.max(...hs);
      let x = (W - rowW) / 2; const base = H / 2 + maxH / 2 - (C.labels ? 8 : 0);
      const slots = ids.map((id, i) => { const s = { x, y: base - hs[i], w: ws[i], h: hs[i], id }; x += ws[i] + gap; return s; });
      const ms = H * C.masterSize; const m = { x: (W - ms) / 2, y: (H - ms) / 2, w: ms, h: ms };
      const nv = clamp(Math.round(C.variants), 0, 4);
      slots.forEach((s, i) => {
        const e = ph < 6 ? eob(clamp((fanE - i * 0.06) / 0.76, 0, 1)) : eio3(clamp((fanE - (slots.length - 1 - i) * 0.05) / 0.8, 0, 1));
        const rx = lerp(m.x, s.x, e), ry = lerp(m.y, s.y, e), rw = lerp(m.w, s.w, e), rh = lerp(m.h, s.h, e);
        const r = C.fCorner * Math.min(rw, rh);
        for (let v = nv; v >= 1; v--) {
          const ve = eob(clamp((stackE - i * 0.05 - (nv - v) * 0.07) / 0.6, 0, 1)); if (ve <= 0) continue;
          const dx = v * rw * 0.07 * ve, dy = -v * rh * 0.07 * ve; const c = cwOf(1 + ((i + v + this.cycle) % 4));
          card(rx + dx, ry + dy, rw, rh, c.tile, r, 1);
          const ps = Math.min(rw, rh) * C.palSize * ve; if (ps > 3) palRaw(rx + dx + rw / 2, ry + dy + rh / 2, ps, c, 0, 1, 0, 0);
        }
        const f = near(rx + rw / 2, ry + rh / 2);
        card(rx, ry, rw, rh, bright(CW[0].tile, f), r, 1);
        pal(rx + rw / 2, ry + rh / 2, Math.min(rw, rh) * C.palSize, CW[0], i * 0.13 + 0.05);
        if (C.labels && labA > 0 && labelUV.length) { const uv = labelUV[s.id], px = labelPx[s.id]; glyph(s.x + s.w / 2 - px[0] / 2, base + 6, px[0], px[1], uv, hex(C.line), labA * e); }
      });
    },
  };

  // ---- wall: switch on, pull back, keep re-tuning ----
  const wall = {
    reset() { this.t = 0; this.scr = new Map(); this.rs = 0.5; },
    rnd() { this.rs = hash(this.rs * 91.7 + 0.13); return this.rs; },
    screen(i, j) { const key = i * 4096 + j; let s = this.scr.get(key); if (!s) { s = { cw: 1 + Math.floor(h2(i + 50, j + 50) * 4), fl: 0, next: -1, seed: h2(i, j + 9) }; this.scr.set(key, s); } return s; },
    step(dt) {
      this.t += dt;
      for (const s of this.scr.values()) if (s.fl > 0) { s.fl -= dt; if (s.fl <= 0 && s.next >= 0) { s.cw = s.next; s.next = -1; } }
      const k = Math.min(1, C.retune * dt); const list = this.vis || [];
      if (list.length && this.rnd() < k * 4) { const s = list[Math.floor(this.rnd() * list.length)]; if (s.fl <= 0) { s.fl = 0.28; s.next = 1 + ((s.cw + Math.floor(this.rnd() * 3)) % 4); } }
    },
    draw() {
      const cols = clamp(Math.round(C.cols), 3, 24); const zEnd = 3 / cols; const intro = C.intro;
      const e = intro > 0 ? eio3(this.t / intro) : 1; const z = Math.pow(zEnd, e);
      const cw0 = W / 3, ch0 = cw0 * 2 / 3; const sw = cw0 * z, sh = ch0 * z; const cx = W / 2, cy = H / 2;
      card(0, 0, W, H, hex(C.bezel), 0, 1);
      const off = mix(hex(C.bezel), WHITE, 0.06);
      const ri = Math.ceil(W / (2 * sw)) + 1, rj = Math.ceil(H / (2 * sh)) + 1; const vis = [];
      for (let i = -ri; i <= ri; i++) for (let j = -rj; j <= rj; j++) {
        const sx = cx + i * sw, sy = cy + (j + 0.5) * sh;
        if (sx + sw / 2 < 0 || sx - sw / 2 > W || sy + sh / 2 < 0 || sy - sh / 2 > H) continue;
        const s = this.screen(i, j); vis.push(s);
        const ins = sw * C.bezelW; const x0 = sx - sw / 2 + ins, y0 = sy - sh / 2 + ins, w = sw - 2 * ins, h = sh - 2 * ins; if (w < 1 || h < 1) continue;
        const d = Math.hypot(i, j + 0.5); const ton = intro > 0 ? 0.2 + d * intro * 0.085 + s.seed * 0.6 : 0;
        const a = clamp((this.t - ton) / 0.35, 0, 1);
        card(x0, y0, w, h, off, 0, 1);
        if (a <= 0) continue;
        let al = a < 1 ? (Math.sin(this.t * 60 + i * 3 + j) > -0.3 ? a : a * 0.4) : 1;
        if (s.fl > 0) al *= Math.sin(this.t * 70 + s.seed * 9) > -0.2 ? 0.55 : 1;
        const c = cwOf(s.cw); const f = near(sx, sy);
        card(x0, y0, w, h, bright(c.tile, f), 0, al);
        if (h * C.palSize > 3) pal(sx, sy, h * C.palSize, c, s.seed, al);
      }
      this.vis = vis;
    },
  };

  // ---- mosaic: fill, pull back, render, repeat ----
  const mosaic = {
    reset() { this.t = 0; this.level = 0; this.ph = 0; this.tiles = this.pack(); },
    pack() {
      const N = clamp(Math.round(C.tiles), 5, 25), pitch = 2400 / N, rowH = pitch * 0.9, R = Math.ceil(2400 / rowH) + 1; const out = [];
      for (let r = 0; r < R; r++) for (let c = 0; c <= N; c++) {
        const x = 1200 + (c - N / 2) * pitch + (r & 1 ? pitch / 2 : 0), y = 1200 + (r - (R - 1) / 2) * rowH;
        const k = classify(x, y); if (k < 0) continue; out.push({ x, y, k, d: Math.hypot(x - 1200, y - 1200) + hash(r * 31 + c) * 260 });
      }
      out.sort((a, b) => a.d - b.d); out.forEach((t, i) => { t.rank = i / out.length; t.seed = hash(i * 1.7); });
      this.pitch = pitch; this.N = N; this.kc = Math.max(0, classify(1200, 1200)); return out;
    },
    step(dt) {
      this.t += dt;
      if (this.ph === 0) { if (this.t >= C.fillTime + 0.4) { this.renderLevel(); this.ph = 1; this.t = 0; } }
      else if (this.ph === 1) { if (this.t >= C.zoomTime) { if (C.endless) { this.renderLevel(); this.level++; this.t = 0; } else { this.ph = 2; this.t = 0; } } }
      else if (this.t >= 2.2) this.reset();
    },
    // arrange one level: tile kind k → slot MAP[v][k]; drawn live (level 0) or from the current rendered set
    arrange(box, cx, cy, v, live, pop, scaleAt) {
      const MAP = [[0, 1, 2], [1, 0, 2], [2, 1, 0]]; const KINDV = [[CW[0], CW.dark, CW.mint], [CW.dark, CW[0], CW.mint], [CW.mint, CW.dark, CW[0]]];
      const ts = this.pitch * 0.95 / 2400 * box;
      for (const tl of this.tiles) {
        const e = pop ? pop(tl) : 1; if (e <= 0) continue;
        const sx = cx + (tl.x - 1200) / 2400 * box, sy = cy + (tl.y - 1200) / 2400 * box; const s = ts * e * (scaleAt ? scaleAt(sx, sy) : 1);
        if (s < 0.5) continue;
        if (live) pal(sx, sy, s, KINDV[v][tl.k], tl.seed, 1);
        else level(sx - s / 2 + Math.sin(TT * 2.4 + tl.seed * TAU) * s * 0.02 * C.bob, sy - s / 2, s, s, MAP[v][tl.k], 1);
      }
    },
    renderLevel() {
      ensureFbos(); const other = 1 - cur; const live = this.level === 0;
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // rendered still: no pointer, no bob, no blink — the texture must match what was on screen at rest
      const savedPtr = ptr.on, savedBob = C.bob, savedBlink = C.blink; ptr.on = false; C.bob = 0; C.blink = false;
      for (let v = 0; v < 3; v++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboSet[other][v].fb); gl.viewport(0, 0, FBO_S, FBO_S); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        n = 0; this.arrange(FBO_S, FBO_S / 2, FBO_S / 2, v, live, null, null);
        flush([FBO_S, FBO_S], -1);
      }
      ptr.on = savedPtr; C.bob = savedBob; C.blink = savedBlink;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      cur = other;
    },
    draw() {
      const S1 = H * C.mosaicSize, cx = W / 2, cy = H / 2, N = this.N;
      const zt = this.ph === 1 ? eio3(this.t / Math.max(C.zoomTime, 1e-3)) : this.ph === 2 ? 1 : 0;
      const z = Math.pow(1 / N, zt), box = S1 * z;
      const lift = (sx, sy) => 1 + 0.15 * C.lift * near(sx, sy);
      if (this.ph >= 1) {
        // the next level assembles around the unit as the camera pulls back
        const pop = tl => (Math.abs(tl.x - 1200) < 1 && Math.abs(tl.y - 1200) < 1) ? 0 : eob(clamp((this.t - 0.1 - tl.rank * C.zoomTime * 0.8) / 0.5, 0, 1));
        this.arrange(box * N, cx, cy, 0, false, pop, lift);
      }
      if (this.level === 0 && (this.ph === 0 || box > 160)) this.arrange(box, cx, cy, 0, true, this.ph === 0 ? tl => eob(clamp((this.t - 0.15 - tl.rank * C.fillTime) / 0.45, 0, 1)) : null, lift);
      else { const s = box * 0.95 * lift(cx, cy); level(cx - s / 2, cy - s / 2, s, s, [0, 1, 2][this.kc], 1); }
      if (this.ph === 2) { const a = clamp((this.t - 1.6) / 0.6, 0, 1); if (a > 0) card(0, 0, W, H, hex(C.bg), 0, a); }
    },
  };

  // ---- feed: columns multiply, then scroll at their own pace ----
  const feed = {
    reset() { this.t = 0; this.off = []; this.damp = []; },
    step(dt) {
      this.t += dt; const cols = clamp(Math.round(C.columns), 1, 7);
      const speed = C.scroll * H * (1 + C.ramp * Math.min(this.t / 10, 1));
      const lay = this.layout(); 
      for (let k = 0; k < cols; k++) {
        if (this.off[k] == null) { this.off[k] = hash(k * 5 + 2) * 400; this.damp[k] = 1; }
        const x = lay.x(k); const over = ptr.on && Math.abs(ptr.sx - x) < lay.cw / 2;
        this.damp[k] += ((over ? 0.12 : 1) - this.damp[k]) * Math.min(1, dt * 6);
        this.off[k] += speed * (0.75 + hash(k * 3 + 1) * 0.6) * this.damp[k] * dt;
      }
    },
    layout() {
      const cols = clamp(Math.round(C.columns), 1, 7); const STEP = 1.5;
      const lay = nn => { const gap = W * C.feedGap; const cw = Math.min(W * 0.2, (W * 0.9 - (nn - 1) * gap) / nn); return { cw, pitch: cw + gap }; };
      let nPrev = cols, nNext = cols, p = 0;
      if (C.feedIntro) { nPrev = Math.min(cols, Math.floor(this.t / STEP) + 1); nNext = Math.min(cols, nPrev + 1); const q = this.t - (nPrev - 1) * STEP; p = nPrev === cols ? 0 : eio3((q - (STEP - 0.55)) / 0.55); }
      const A = lay(nPrev), B = lay(nNext); const cw = lerp(A.cw, B.cw, p), pitch = lerp(A.pitch, B.pitch, p), nS = lerp(nPrev, nNext, p);
      return { cw, pitch, nS, nPrev, nNext, p, x: k => W / 2 + (k - (nS - 1) / 2) * pitch };
    },
    draw() {
      const lay = this.layout(); const asp = [9 / 16, 0.8, 1][clamp(Math.round(C.cardAspect), 0, 2)];
      const cw = lay.cw, ch = cw / asp, sp = ch + cw * 0.14;
      for (let k = 0; k < lay.nNext; k++) {
        const a = k >= lay.nPrev ? lay.p : 1; if (a <= 0) continue;
        const x = lay.x(k); const off = (this.off[k] || 0) + hash(k * 5 + 2) * sp * 3;
        const j0 = Math.floor((off - H) / sp) - 1;
        for (let j = Math.max(0, j0); j < j0 + 12; j++) {
          const y = H + 10 + j * sp - off; if (y > H + 10) break; if (y + ch < -10) continue;
          const c = cwOf(1 + Math.floor(h2(k, j) * 4)); const f = near(x, y + ch / 2);
          card(x - cw / 2, y, cw, ch, bright(c.tile, f), cw * 0.1, a);
          if (C.stories) { const ink = hex(C.line), segW = (cw - 12 - 6) / 3; for (let s = 0; s < 3; s++) card(x - cw / 2 + 6 + s * (segW + 3), y + 5, segW, 2, ink, 1, a * (s === j % 3 ? 0.7 : 0.22)); }
          pal(x, y + ch / 2, cw * C.palSize, c, h2(k + 7, j), a);
        }
      }
    },
  };
  const impl = { warhol, formats, wall, mosaic, feed };

  // ==================== effect ====================
  let mode = null, W0 = 0, H0 = 0;
  function syncSize() {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    dpr = canvas.width / w; if (w !== W0 || h !== H0) { W = w; H = h; W0 = w; H0 = h; }
  }
  function ensureMode() {
    const m = MODES[clamp(Math.round(C.mode), 0, MODES.length - 1)];
    if (mode !== m) { mode = m; impl[m].reset(); }
  }
  return {
    rebuild() { mode = null; },
    dispose() { cls2d = null; },
    frame(dt, mouse) {
      syncSize(); ensureMode(); colourways();
      const present = mouse[0] < 50 && mouse[1] < 50;
      if (present) { ptr.x = (mouse[0] * 0.5 + 0.5) * W; ptr.y = (0.5 - mouse[1] * 0.5) * H; }
      if (present && !ptr.on) { ptr.sx = ptr.x; ptr.sy = ptr.y; }
      ptr.on = present;
      const k = 1 - Math.exp(-dt * 12); ptr.sx += (ptr.x - ptr.sx) * k; ptr.sy += (ptr.y - ptr.sy) * k;
      if (dt > 0) { TT += dt; impl[mode].step(Math.min(dt, 1 / 20) * C.tempo); }
      n = 0; impl[mode].draw();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
      const bg = hex(C.bg); gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      flush([W, H], 1);
    },
  };
}
