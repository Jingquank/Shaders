function createEffect(canvas, C) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // ==================== pal: the mascot as a signed-distance field ====================
  // The body is an exact SDF (a 2x2 rounded box: full-round on top, 281/998 at the
  // bottom corners — straight from pal-standard.svg). The eyes and smile are the real
  // SVG paths rasterised once into a two-channel mask and sampled in body-local space,
  // so every deformation carries the face with it. Three directions share the pal:
  //   goo     — the body smooth-unions with a blob under the pointer and a lagging droplet
  //   sticker — die-cut vinyl: offset border, soft shadow, 2.5D tilt, a sheen sweep
  //   echo    — the pal chases the pointer on a spring, leaving onion-skin ghosts
  // A composition rule sizes and places the pal from the canvas aspect alone, so the
  // same engine reads on a 1:1 tile, a 9:16 story, a 4:5 feed card or a 16:9 hero.
  const PAL = {
    eye1: ['M750.604 888.966L784.4 940.523C830.18 1010.36 750.768 1094.38 678.451 1052.63C513.631 957.473 457.149 746.695 552.317 581.859C593.963 509.727 704.423 542.407 700.111 625.585L696.772 689.985C693.125 760.348 711.98 830.043 750.604 888.966Z', 202, 361],
    eye2: ['M412.168 979.695L445.383 1030.92C490.376 1100.3 411.246 1184.49 339.811 1143.24C177 1049.24 122.149 839.407 217.317 674.571C258.962 602.439 368.239 634.437 363.528 717.384L359.88 781.605C355.894 851.773 374.208 921.156 412.168 979.695Z', 202, 361],
    mouth: ['M409.173 773.183L286.996 835.116C121.496 919.011 180.895 1170.01 366.233 1170.01C788.647 1170.01 1131.12 825.667 1131.12 400.893C1131.12 215.01 882.537 154.916 798.517 320.487L733.466 448.679C662.391 588.741 548.805 702.401 409.173 773.183Z', 518, 859],
    hi: ['M870.737 389.282C933.168 425.328 954.559 505.165 918.514 567.597C882.468 630.028 802.63 651.419 740.199 615.374L657.885 567.841C686.64 530.821 712.012 490.97 733.47 448.684L787.867 341.451L870.737 389.282Z', 518, 859],
  };
  // eyes -> R, smile minus its highlight -> G, on the SVG's 2400-unit canvas (body box at 202..2198)
  function featureCanvas() {
    const N = 1024, cv = document.createElement('canvas'); cv.width = cv.height = N;
    const x = cv.getContext('2d'); x.scale(N / 2400, N / 2400);
    x.fillStyle = '#000'; x.fillRect(0, 0, 2400, 2400);
    x.fillStyle = '#f00';
    for (const k of ['eye1', 'eye2']) { x.save(); x.translate(PAL[k][1], PAL[k][2]); x.fill(new Path2D(PAL[k][0])); x.restore(); }
    x.save(); x.translate(518, 859); x.fillStyle = '#0f0'; x.fill(new Path2D(PAL.mouth[0])); x.fillStyle = '#000'; x.fill(new Path2D(PAL.hi[0])); x.restore();
    return cv;
  }

  const VS = `#version 300 es
  void main(){ vec2 v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0); }`;
  const FS = `#version 300 es
  precision highp float;
  out vec4 O;
  uniform vec2 uRes; uniform float uDpr, uT; uniform int uMode;
  uniform vec2 uC; uniform float uS;
  uniform vec2 uPtr; uniform float uPtrOn;
  uniform vec2 uGaze; uniform float uBlink, uSmile;
  uniform vec2 uDrop; uniform float uDropR, uPull, uWobble, uGloss;
  uniform vec2 uTilt; uniform float uBorder, uShadow, uSheen, uGrain;
  uniform vec2 uVel; uniform float uStretch; uniform int uGhostN;
  uniform vec4 uGhost[8];
  uniform vec3 uBg, uBody, uFeat, uShade, uG1, uG2, uG3, uG4;
  uniform sampler2D uTex;

  const vec2 MOUTH_C = vec2(-0.03, 0.32);

  // the body: full-round on top (r = 1), 281/998 at the bottom corners. y-down like the SVG.
  float sdBody(vec2 p){ float r = p.y > 0.0 ? 0.282 : 1.0; vec2 q = abs(p) - 1.0 + r; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }
  float smin(float a, float b, float k){ float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
  vec2 uvOf(vec2 p){ return 0.5 + p * (998.0 / 2400.0); }
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // analytic coverage from a unit-space distance, given backing px per unit
  float cov(float d, float s){ float w = 0.75 / s; return 1.0 - smoothstep(-w, w, d); }
  // eyes shift with the gaze and squash for the blink; the smile scales about its own centre
  float feat(vec2 p, vec2 gaze, float blink, float smile){
    vec2 pe = p - gaze; pe.y = pe.y / max(1.0 - blink, 0.05);
    float e = texture(uTex, uvOf(pe)).r;
    vec2 pm = p - gaze * 0.5; pm = MOUTH_C + (pm - MOUTH_C) / smile;
    float m = texture(uTex, uvOf(pm)).g;
    return smoothstep(0.42, 0.58, max(e, m));
  }
  vec3 pal(vec3 col, vec2 p, float s, vec2 gaze, float blink, float smile){
    float c = cov(sdBody(p), s);
    col = mix(col, uBody * (1.0 - 0.04 * p.y), c);
    return mix(col, uFeat, feat(p, gaze, blink, smile) * c);
  }
  vec2 wob(vec2 p){ return p + uWobble * vec2(sin(p.y * 2.5 + uT * 1.3), cos(p.x * 2.7 + uT * 1.1)); }
  float goo(vec2 p, vec2 q, float R, vec2 dr, float rr){
    p = wob(p);
    float d = smin(sdBody(p), length(p - q) - R, 0.5);
    return smin(d, length(p - dr) - rr, 0.35);
  }

  void main(){
    vec2 f = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;   // css px, y-down
    float S = uS * uDpr;                                               // backing px per unit
    vec3 col = uBg;

    if (uMode == 0) {                                                  // ---- goo
      vec2 p = (f - uC) / uS;
      vec2 q = (uPtr - uC) / uS; float dq = length(q);
      float R = uPull * smoothstep(3.8, 1.2, dq) * max(uPtrOn, 0.55);
      vec2 dr = (uDrop - uC) / uS;
      float d = goo(p, q, R, dr, uDropR);
      vec2 e = vec2(0.012, 0.0);
      vec2 g = vec2(goo(p + e.xy, q, R, dr, uDropR) - goo(p - e.xy, q, R, dr, uDropR), goo(p + e.yx, q, R, dr, uDropR) - goo(p - e.yx, q, R, dr, uDropR)) / (2.0 * e.x);
      float k = smoothstep(0.0, 0.38, -d);
      vec3 n = normalize(vec3(g * (1.0 - k) * 1.7, 1.0));
      vec3 L = normalize(vec3(-0.45, -0.7, 0.85));
      float dif = 0.78 + 0.3 * max(dot(n, L), 0.0) * uGloss + 0.3 * (1.0 - uGloss) * 0.5;
      float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 28.0) * 0.32 * uGloss;
      float c = cov(d, S);
      col = mix(col, uBody * dif * (0.88 + 0.12 * k) + spec, c);
      col = mix(col, uFeat, feat(wob(p), uGaze * 1.6, uBlink, uSmile) * c);
    }
    else if (uMode == 1) {                                             // ---- sticker
      col = uBg + (hash(floor(f)) - 0.5) * uGrain;
      vec2 p = (f - uC) / uS;
      p *= 1.0 - 0.13 * (uTilt.x * p.x + uTilt.y * p.y);               // the side nearest the pointer lifts toward you
      vec2 off = uTilt * 0.12 + vec2(0.05, 0.13);
      float ds = sdBody(p - off) - uBorder;
      col = mix(col, uShade, (1.0 - smoothstep(-0.02, 0.32, ds)) * uShadow);
      float db = sdBody(p) - uBorder, cb = cov(db, S);
      col = mix(col, vec3(1.0), cb);
      col = pal(col, p, S, uGaze * 0.5, uBlink, uSmile);
      float sheenT = dot(p, normalize(vec2(1.0, -0.7))) - (uTilt.x * 0.9 - uTilt.y * 0.5) * 1.5;
      float sheen = (1.0 - smoothstep(0.0, 0.38, abs(sheenT))) * uSheen;
      col = mix(col, vec3(1.0), sheen * cb);
      float hl = 1.0 - smoothstep(0.0, 1.6 / S, abs(db));
      col = mix(col, uShade, hl * 0.18);
    }
    else {                                                             // ---- echo
      for (int i = 0; i < 8; i++) {
        if (i >= uGhostN) break;
        vec4 g = uGhost[i]; if (g.w < 0.5) continue;
        float age = g.z; float s = uS * (1.0 - age * 0.22);
        vec2 p = (f - g.xy) / s;
        vec3 gc = age < 0.33 ? mix(uG1, uG2, age * 3.0) : age < 0.66 ? mix(uG2, uG3, (age - 0.33) * 3.0) : mix(uG3, uG4, (age - 0.66) * 3.0);
        col = mix(col, gc, cov(sdBody(p), s * uDpr) * (1.0 - age) * 0.92);
      }
      vec2 p = (f - uC) / uS;
      float sp = length(uVel) / uS;
      vec2 dir = sp > 1e-3 ? uVel / length(uVel) : vec2(1.0, 0.0);
      vec2 perp = vec2(-dir.y, dir.x);
      float st = 1.0 + min(sp * 0.05, uStretch);
      vec2 pv = vec2(dot(p, dir) / st, dot(p, perp) * st);
      p = pv.x * dir + pv.y * perp;
      col = pal(col, p, S, uGaze, uBlink, uSmile);
    }
    O = vec4(col, 1.0);
  }`;

  const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
  const prog = gl.createProgram(); gl.attachShader(prog, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const U = {};
  for (const n of ['uRes', 'uDpr', 'uT', 'uMode', 'uC', 'uS', 'uPtr', 'uPtrOn', 'uGaze', 'uBlink', 'uSmile', 'uDrop', 'uDropR', 'uPull', 'uWobble', 'uGloss', 'uTilt', 'uBorder', 'uShadow', 'uSheen', 'uGrain', 'uVel', 'uStretch', 'uGhostN', 'uGhost', 'uBg', 'uBody', 'uFeat', 'uShade', 'uG1', 'uG2', 'uG3', 'uG4', 'uTex']) U[n] = gl.getUniformLocation(prog, n);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, featureCanvas());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.uniform1i(U.uTex, 0);
  const G = new Float32Array(32);

  // ==================== simulation state ====================
  const sv = () => ({ x: 0, v: 0 });
  const S = {
    W: 1, H: 1, t: 0, ptr: { x: 0, y: 0, on: false },
    sm: { x: sv(), y: sv() }, gaze: { x: sv(), y: sv() }, smile: { x: 1, v: 0 }, tilt: { x: sv(), y: sv() },
    drop: { x: sv(), y: sv() }, lead: { x: sv(), y: sv() }, trail: [], lastTrail: 0, leadInit: false,
    blink: { next: 1.5 + Math.random() * 3, start: -1 },
  };
  const spring = (o, target, k, c, dt) => { o.v += (k * (target - o.x) - c * o.v) * dt; o.x += o.v * dt; };
  const mode = () => clamp(Math.round(C.direction), 0, 2);
  // copy space: the control, or the host marking this canvas as carrying copy (the lineup's hero)
  const copy = () => C.copySpace || canvas.dataset.copy === '1';

  // the composition rule: where the pal sits and how big, from the canvas aspect alone
  function compose() {
    const w = S.W, h = S.H, m = Math.min(w, h), a = w / h, md = mode();
    const kind = m < 110 ? 0 : a < 0.7 ? 1 : a < 1.3 ? 2 : 3;
    let s, cx = w / 2, cy = h / 2;
    if (kind === 0) s = m * (md === 2 ? 0.24 : 0.31);
    else if (kind === 1) s = Math.min(0.30 * h, 0.38 * w);
    else if (kind === 2) s = Math.min(0.30 * h, 0.30 * w);
    else { s = 0.30 * h; if (copy()) cx = w * 0.66; }
    if (md === 1) s *= 1.08;
    if (md === 2) s *= 0.8;
    s *= C.palScale;
    return { kind, s, cx, cy };
  }

  function step(dt) {
    const c = compose(); const { s } = c; const md = mode();
    S.t += dt;
    // a virtual pointer keeps the pal alive when nobody is hovering
    const rt = S.t * C.speed;
    const vx = c.cx + s * 1.8 * C.wander * Math.sin(rt * 0.41), vy = c.cy + s * 1.0 * C.wander * Math.sin(rt * 0.63);
    const idle = C.idle && !S.ptr.on;
    const tx = S.ptr.on ? S.ptr.x : idle ? vx : c.cx, ty = S.ptr.on ? S.ptr.y : idle ? vy : c.cy;
    spring(S.sm.x, tx, 90, 16, dt); spring(S.sm.y, ty, 90, 16, dt);
    const px = S.sm.x.x, py = S.sm.y.x;

    // echo: the lead pal chases the pointer inside the frame, keeping clear of the copy on wide frames
    if (!S.leadInit) {                       // first frame / resize: everything starts at the composition centre
      for (const o of [S.lead, S.sm, S.drop]) { o.x.x = c.cx; o.y.x = c.cy; o.x.v = o.y.v = 0; }
      S.trail.length = 0; S.leadInit = true;
    }
    const minX = c.kind === 3 && copy() ? Math.max(s * 1.1, S.W * 0.45) : s * 1.1;
    spring(S.lead.x, clamp(tx, minX, S.W - s * 1.1), C.chase, C.settle, dt);
    spring(S.lead.y, clamp(ty, s * 1.1, S.H - s * 1.1), C.chase, C.settle, dt);
    const cx = md === 2 ? S.lead.x.x : c.cx, cy = md === 2 ? S.lead.y.x : c.cy;
    const n = Math.max(1, Math.round(C.ghosts));
    if (md === 2 && S.t - S.lastTrail > C.ghostLife / n * 0.55) { S.trail.push({ x: cx, y: cy, t: S.t }); S.lastTrail = S.t; while (S.trail.length > n) S.trail.shift(); }

    // gaze, smile, tilt — springs toward the effective pointer
    const dx = (px - cx) / s, dy = (py - cy) / s; const g = C.gaze;
    spring(S.gaze.x, clamp(dx * g, -g, g), 60, 12, dt); spring(S.gaze.y, clamp(dy * g, -g * 0.8, g * 0.8), 60, 12, dt);
    spring(S.smile, 1 + C.smileLift * (S.ptr.on ? 1 : 0), 50, 10, dt);
    spring(S.tilt.x, clamp(dx * 0.45, -1, 1) * C.tilt, 40, 9, dt); spring(S.tilt.y, clamp(dy * 0.45, -1, 1) * C.tilt, 40, 9, dt);
    // goo droplet lags the pointer and only exists once it's clear of the body
    spring(S.drop.x, px, 14, 5, dt); spring(S.drop.y, py, 14, 5, dt);
    const ddx = (S.drop.x.x - cx) / s, ddy = (S.drop.y.x - cy) / s;
    const r = ddy > 0 ? 0.282 : 1.0, qx = Math.abs(ddx) - 1 + r, qy = Math.abs(ddy) - 1 + r;
    const dBody = Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
    S.dropR = C.dropSize * clamp(dBody - 0.2, 0, 1);

    // blink schedule
    let blink = 0;
    if (C.blinkRate > 0) {
      if (S.blink.start < 0 && S.t > S.blink.next) S.blink.start = S.t;
      if (S.blink.start >= 0) { const u = (S.t - S.blink.start) / 0.24; if (u >= 1) { S.blink.start = -1; S.blink.next = S.t + (2.2 + Math.random() * 3.2) / C.blinkRate; } else blink = Math.sin(u * Math.PI); }
    }
    S.frame = { c, cx, cy, px, py, on: S.ptr.on ? 1 : 0.6, blink };
  }

  function draw() {
    const F = S.frame; if (!F) return;
    const dpr = canvas.width / Math.max(S.W, 1);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uRes, canvas.width, canvas.height); gl.uniform1f(U.uDpr, dpr); gl.uniform1f(U.uT, S.t);
    gl.uniform1i(U.uMode, mode());
    gl.uniform2f(U.uC, F.cx, F.cy); gl.uniform1f(U.uS, F.c.s);
    gl.uniform2f(U.uPtr, F.px, F.py); gl.uniform1f(U.uPtrOn, F.on);
    gl.uniform2f(U.uGaze, S.gaze.x.x, S.gaze.y.x); gl.uniform1f(U.uBlink, F.blink); gl.uniform1f(U.uSmile, S.smile.x);
    gl.uniform2f(U.uDrop, S.drop.x.x, S.drop.y.x); gl.uniform1f(U.uDropR, S.dropR || 0);
    gl.uniform1f(U.uPull, C.pull); gl.uniform1f(U.uWobble, C.wobble); gl.uniform1f(U.uGloss, C.gloss);
    gl.uniform2f(U.uTilt, S.tilt.x.x, S.tilt.y.x); gl.uniform1f(U.uBorder, C.border); gl.uniform1f(U.uShadow, C.shadow); gl.uniform1f(U.uSheen, C.sheen); gl.uniform1f(U.uGrain, C.grain);
    gl.uniform2f(U.uVel, S.lead.x.v, S.lead.y.v); gl.uniform1f(U.uStretch, C.stretch);
    G.fill(0); const n = Math.max(1, Math.round(C.ghosts));
    S.trail.forEach((g, i) => { if (i >= 8) return; const age = (S.t - g.t) / C.ghostLife; if (age < 1) { G[i * 4] = g.x; G[i * 4 + 1] = g.y; G[i * 4 + 2] = age; G[i * 4 + 3] = 1; } });
    gl.uniform4fv(U.uGhost, G); gl.uniform1i(U.uGhostN, Math.min(n, 8));
    gl.uniform3f(U.uBg, ...hex(C.bg)); gl.uniform3f(U.uBody, ...hex(C.body)); gl.uniform3f(U.uFeat, ...hex(C.feature)); gl.uniform3f(U.uShade, ...hex(C.shade));
    gl.uniform3f(U.uG1, ...hex(C.ghost1)); gl.uniform3f(U.uG2, ...hex(C.ghost2)); gl.uniform3f(U.uG3, ...hex(C.ghost3)); gl.uniform3f(U.uG4, ...hex(C.ghost4));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ==================== effect ====================
  function syncSize() {
    const W = Math.max(1, canvas.clientWidth), H = Math.max(1, canvas.clientHeight);
    if (W !== S.W || H !== S.H) { S.W = W; S.H = H; S.leadInit = false; }
  }
  return {
    rebuild() { S.leadInit = false; },
    dispose() { gl.deleteTexture(tex); gl.deleteProgram(prog); },
    frame(dt, mouse) {
      syncSize();
      const present = mouse[0] < 50 && mouse[1] < 50;
      S.ptr.on = present;
      if (present) { S.ptr.x = (mouse[0] * 0.5 + 0.5) * S.W; S.ptr.y = (0.5 - mouse[1] * 0.5) * S.H; }
      if (dt > 0 || !S.frame) step(Math.max(dt, 0));
      draw();
    },
  };
}
