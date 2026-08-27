function createEffect(canvas, C) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, desynchronized: true, powerPreference: 'high-performance' });
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

  // ==================== wireframe globe: instanced 2d line segments ====================
  // Every graticule line is projected on the CPU each frame and emitted as
  // screen-space segments; iColor is per-instance so meridians, parallels,
  // accents and the rim all draw in one instanced call.

  const VS_LINE = `#version 300 es
  layout(location=0) in vec2 corner;    // x: 0..1 along, y: -1..1 across
  layout(location=1) in vec4 iSeg;      // ax, ay, bx, by (unit space)
  layout(location=2) in vec2 iMeta;     // width px, alpha
  layout(location=3) in vec3 iColor;
  uniform vec2 uRes;
  out float vAcross; out float vHalfPx; out float vAlpha; out vec3 vColor;
  void main() {
    vec2 a = iSeg.xy, b = iSeg.zw;
    vec2 dir = normalize(b - a + 1e-6);
    vec2 perp = vec2(-dir.y, dir.x);
    float scale = 0.5 * min(uRes.x, uRes.y);
    float halfU = (iMeta.x * 0.5 + 1.0) / scale;
    vec2 p = mix(a, b, corner.x) + perp * halfU * corner.y;
    gl_Position = vec4(p * scale / (0.5 * uRes), 0.0, 1.0);
    vAcross = corner.y * (iMeta.x * 0.5 + 1.0);
    vHalfPx = iMeta.x * 0.5;
    vAlpha = iMeta.y;
    vColor = iColor;
  }`;
  const FS_LINE = `#version 300 es
  precision highp float;
  in float vAcross; in float vHalfPx; in float vAlpha; in vec3 vColor;
  out vec4 o;
  void main() {
    float edge = smoothstep(vHalfPx + 0.7, max(vHalfPx - 0.7, 0.0), abs(vAcross));
    o = vec4(vColor, edge * vAlpha);
  }`;
  const VS_DOT = `#version 300 es
  layout(location=0) in vec2 corner;    // -1..1
  layout(location=1) in vec4 iDot;      // x, y, size px, alpha
  uniform vec2 uRes;
  out vec2 vLocal; out float vSize; out float vAlpha;
  void main() {
    float scale = 0.5 * min(uRes.x, uRes.y);
    float rU = (iDot.z * 0.5 + 1.5) / scale;
    vec2 p = iDot.xy + corner * rU;
    gl_Position = vec4(p * scale / (0.5 * uRes), 0.0, 1.0);
    vLocal = corner * (iDot.z * 0.5 + 1.5);
    vSize = iDot.z * 0.5;
    vAlpha = iDot.w;
  }`;
  const FS_DOT = `#version 300 es
  precision highp float;
  in vec2 vLocal; in float vSize; in float vAlpha;
  uniform vec3 uColor; uniform float uShape;
  out vec4 o;
  void main() {
    vec2 q = vLocal;
    float d;
    if (uShape < 0.5)      d = length(q) - vSize;                    // circle
    else if (uShape < 1.5) d = max(abs(q.x), abs(q.y)) - vSize;      // square
    else if (uShape < 2.5) d = (abs(q.x) + abs(q.y)) * 0.82 - vSize; // diamond
    else                   d = abs(length(q) - vSize * 0.75) - vSize * 0.28; // ring
    o = vec4(uColor, smoothstep(0.8, -0.8, d) * vAlpha);
  }`;
  function mkProgram(vs, fs) {
    const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  // callout text: number + label strips rasterized into a 2d-canvas atlas,
  // drawn as tinted quads (glyph shape lives in the alpha channel)
  const VS_TXT = `#version 300 es
  layout(location=0) in vec2 corner;    // 0..1
  uniform vec2 uRes, uPos, uSizePx;
  uniform float uAlignX;                // 0 = grow right of uPos, 1 = grow left
  uniform vec4 uUV;                     // u0, v0 (top), u1, v1 (bottom)
  out vec2 vUV;
  void main() {
    float scale = 0.5 * min(uRes.x, uRes.y);
    vec2 sz = uSizePx / scale;
    vec2 p = uPos + vec2((corner.x - uAlignX) * sz.x, (corner.y - 0.5) * sz.y);
    gl_Position = vec4(p * scale / (0.5 * uRes), 0.0, 1.0);
    vUV = vec2(mix(uUV.x, uUV.z, corner.x), mix(uUV.w, uUV.y, corner.y));
  }`;
  const FS_TXT = `#version 300 es
  precision highp float;
  in vec2 vUV;
  uniform sampler2D uTex;
  out vec4 o;
  void main() { o = texture(uTex, vUV); }`;

  const progLine = mkProgram(VS_LINE, FS_LINE);
  const progDot = mkProgram(VS_DOT, FS_DOT);
  const progTxt = mkProgram(VS_TXT, FS_TXT);
  const U = (p, n) => gl.getUniformLocation(p, n);

  const MAX_E = 12000, MAX_D = 2048, RIM_N = 96;
  const segData = new Float32Array(MAX_E * 4);
  const segMeta = new Float32Array(MAX_E * 2);
  const segColor = new Float32Array(MAX_E * 3);
  const dotData = new Float32Array(MAX_D * 4);
  function mkVao(corners, instances) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const cBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cBuf);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (const it of instances) {
      gl.bindBuffer(gl.ARRAY_BUFFER, it.buf);
      gl.bufferData(gl.ARRAY_BUFFER, it.bytes, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(it.loc);
      gl.vertexAttribPointer(it.loc, it.size, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(it.loc, 1);
    }
    gl.bindVertexArray(null);
    return vao;
  }
  const segBuf = gl.createBuffer(), segMetaBuf = gl.createBuffer(), segColorBuf = gl.createBuffer(), dotBuf = gl.createBuffer();
  const vaoLine = mkVao(new Float32Array([0,-1, 1,-1, 0,1, 1,1]),
    [{ buf: segBuf, bytes: segData.byteLength, loc: 1, size: 4 },
     { buf: segMetaBuf, bytes: segMeta.byteLength, loc: 2, size: 2 },
     { buf: segColorBuf, bytes: segColor.byteLength, loc: 3, size: 3 }]);
  const vaoDot = mkVao(new Float32Array([-1,-1, 1,-1, -1,1, 1,1]),
    [{ buf: dotBuf, bytes: dotData.byteLength, loc: 1, size: 4 }]);
  const vaoTxt = mkVao(new Float32Array([0,0, 1,0, 0,1, 1,1]), []);

  // ---- callout text atlas: re-rasterized only when texts / sizes / colours /
  //      dpr / font readiness change. Colours are baked into the atlas (number
  //      and label differ), so the quad shader samples RGBA directly. ----
  // Satoshi is served by the studio shell (index.html); standalone exports get
  // it via this injected link. Until it loads, sans-serif renders, then the
  // signature bust below repaints the atlas in Satoshi.
  if (!document.getElementById('satoshi-font')) {
    const lk = document.createElement('link');
    lk.id = 'satoshi-font';
    lk.rel = 'stylesheet';
    lk.href = 'https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&display=swap';
    document.head.appendChild(lk);
  }
  // the Satoshi type scale (mirrors the studio design system):
  // [px, weight, tracking em, leading, uppercase]
  // display1..3, h1..h4, body large, body, body small, caption, label, micro
  const TYPE_SCALE = [
    [80, 500, -0.03, 1, 0], [64, 500, -0.025, 1.04, 0], [52, 500, -0.02, 1.08, 0],
    [40, 700, -0.02, 1.1, 0], [32, 700, -0.015, 1.15, 0], [24, 500, -0.01, 1.25, 0],
    [20, 500, -0.005, 1.3, 0], [18, 400, 0, 1.6, 0], [16, 400, 0, 1.6, 0],
    [14, 400, 0.005, 1.55, 0], [13, 400, 0.01, 1.45, 0], [12, 500, 0.08, 1.4, 1],
    [11, 500, 0.02, 1.4, 0],
  ];
  const typeStyle = v => TYPE_SCALE[Math.min(Math.max(Math.round(v) || 0, 0), TYPE_SCALE.length - 1)];
  const txtCv = document.createElement('canvas');
  const tctx = txtCv.getContext('2d');
  let txtTex = null, txtSig = '', txtRects = [];
  let fontReady = document.fonts ? document.fonts.check('500 16px Satoshi') : false;
  if (!fontReady && document.fonts) {
    Promise.all([
      document.fonts.load('400 16px Satoshi'),
      document.fonts.load('500 16px Satoshi'),
      document.fonts.load('700 16px Satoshi'),
    ]).then(sets => {
      if (sets.some(fs => fs.length)) { fontReady = true; txtSig = ''; }
    }).catch(() => {});
  }
  const ANN_MAX = 6;
  function rasterizeCallouts(n, dpr) {
    const ns = typeStyle(C.annNumStyle), ls = typeStyle(C.annLabelStyle);
    const numPx = ns[0] * dpr, lblPx = ls[0] * dpr;
    const numCol = C.annNumColor, lblCol = C.annLabelColor;
    const parts = [n, C.annNumStyle, C.annLabelStyle, Math.round(dpr * 100), numCol, lblCol, fontReady ? 1 : 0];
    for (let i = 1; i <= n; i++) parts.push(C['ann' + i + 'Num'], C['ann' + i + 'Label']);
    const sig = parts.join('\x1f');
    if (sig === txtSig && txtTex) return;
    txtSig = sig;
    const numFont = `${ns[1]} ${Math.round(numPx)}px Satoshi, sans-serif`;
    const lblFont = `${ls[1]} ${Math.round(lblPx)}px Satoshi, sans-serif`;
    const numTrack = ns[2] * numPx, lblTrack = ls[2] * lblPx;
    const canTrack = 'letterSpacing' in tctx;
    const setType = (font, track) => {
      tctx.font = font;
      if (canTrack) tctx.letterSpacing = track + 'px';
    };
    const numLine = numPx * ns[3], lblLine = lblPx * ls[3];
    const pad = Math.ceil(numPx * 0.08) + 2;
    const rows = [];
    let W = 4, H = 4;
    for (let i = 1; i <= n; i++) {
      const num0 = String(C['ann' + i + 'Num'] ?? '');
      const lbl0 = String(C['ann' + i + 'Label'] ?? '');
      const num = ns[4] ? num0.toUpperCase() : num0;
      const lbl = ls[4] ? lbl0.toUpperCase() : lbl0;
      setType(numFont, numTrack);
      const numW = tctx.measureText(num).width;
      setType(lblFont, lblTrack);
      const lblW = tctx.measureText(lbl).width;
      const w = Math.ceil(Math.max(numW, lblW)) + pad * 2;
      const h = Math.ceil(numLine + (lbl ? lblLine : 0)) + pad * 2;
      rows.push({ num, lbl, w, h, numW, lblW });
      W = Math.max(W, w); H += h;
    }
    txtCv.width = W; txtCv.height = H;      // resize resets 2d state
    tctx.clearRect(0, 0, W, H);
    tctx.textBaseline = 'top';
    txtRects = [];
    let y = 0;
    for (const rc of rows) {
      setType(numFont, numTrack);
      tctx.fillStyle = numCol;
      tctx.fillText(rc.num, (rc.w - rc.numW) / 2, y + pad + (numLine - numPx) / 2);
      if (rc.lbl) {
        setType(lblFont, lblTrack);
        tctx.fillStyle = lblCol;
        tctx.fillText(rc.lbl, (rc.w - rc.lblW) / 2, y + pad + numLine + (lblLine - lblPx) / 2);
      }
      txtRects.push({ x: 0, y, w: rc.w, h: rc.h });
      y += rc.h;
    }
    if (canTrack) tctx.letterSpacing = '0px';
    if (!txtTex) txtTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, txtTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, txtCv);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ---- graticule on the unit sphere: y is the polar axis ----
  // kind 0 = parallel (latColor), 1 = meridian (lonColor), 2 = accent
  let polylines = [], nodeDirs = new Float32Array(0), nodeN = 0;
  let annNode = [];                        // per-callout attached node index
  function rebuildGlobe() {
    const detail = Math.max(8, Math.round(C.detail));
    const latN = Math.round(C.parallels), lonN = Math.round(C.meridians);
    polylines = [];
    for (let i = 1; i <= latN; i++) {               // parallels: closed rings
      const lat = -Math.PI / 2 + Math.PI * i / (latN + 1);
      const cl = Math.cos(lat), sl = Math.sin(lat);
      const pts = new Float32Array(detail * 3);
      for (let k = 0; k < detail; k++) {
        const a = k / detail * 2 * Math.PI;
        pts[k * 3] = cl * Math.cos(a); pts[k * 3 + 1] = sl; pts[k * 3 + 2] = cl * Math.sin(a);
      }
      polylines.push({ pts, n: detail, closed: true, kind: 0 });
    }
    const mres = Math.max(4, detail >> 1);          // meridians: open pole-to-pole arcs
    for (let j = 0; j < lonN; j++) {
      const phi = j / lonN * 2 * Math.PI;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const pts = new Float32Array((mres + 1) * 3);
      for (let k = 0; k <= mres; k++) {
        const lat = -Math.PI / 2 + Math.PI * k / mres;
        const cl = Math.cos(lat);
        pts[k * 3] = cl * cp; pts[k * 3 + 1] = Math.sin(lat); pts[k * 3 + 2] = cl * sp;
      }
      polylines.push({ pts, n: mres + 1, closed: false, kind: 1 });
    }
    {                                               // accents: equator + prime meridian
      const eq = new Float32Array(detail * 3), pm = new Float32Array(detail * 3);
      for (let k = 0; k < detail; k++) {
        const a = k / detail * 2 * Math.PI;
        eq[k * 3] = Math.cos(a); eq[k * 3 + 1] = 0; eq[k * 3 + 2] = Math.sin(a);
        pm[k * 3] = Math.sin(a); pm[k * 3 + 1] = -Math.cos(a); pm[k * 3 + 2] = 0;
      }
      polylines.push({ pts: eq, n: detail, closed: true, kind: 2 });
      polylines.push({ pts: pm, n: detail, closed: true, kind: 2 });
    }
    nodeN = Math.min(latN * lonN + 2, MAX_D);       // grid crossings + both poles
    nodeDirs = new Float32Array(nodeN * 3);
    let w = 0;
    for (let i = 1; i <= latN && w < nodeN - 2; i++) {
      const lat = -Math.PI / 2 + Math.PI * i / (latN + 1);
      const cl = Math.cos(lat), sl = Math.sin(lat);
      for (let j = 0; j < lonN && w < nodeN - 2; j++) {
        const phi = j / lonN * 2 * Math.PI;
        nodeDirs[w * 3] = cl * Math.cos(phi); nodeDirs[w * 3 + 1] = sl; nodeDirs[w * 3 + 2] = cl * Math.sin(phi);
        w++;
      }
    }
    nodeDirs[w * 3 + 1] = 1; w++;
    nodeDirs[w * 3 + 1] = -1; w++;
    nodeN = w;
    annNode = [];                          // node indices are stale after a rebuild
  }
  rebuildGlobe();

  // ---- interaction: drag anywhere to rotate; idle spin follows the drag ----
  let yaw = 0.6, yawTarget = 0.6, pitch = -0.15, pitchTarget = -0.15;
  let rotating = false, spinDir = 1, lastU = [0, 0];
  const toUnit = ev => {
    const r = canvas.getBoundingClientRect();
    return [((ev.clientX - r.left) / r.width - 0.5) * 2, (0.5 - (ev.clientY - r.top) / r.height) * 2];
  };
  canvas.addEventListener('pointerdown', ev => {
    rotating = true;
    lastU = toUnit(ev);
    canvas.setPointerCapture(ev.pointerId);
  });
  canvas.addEventListener('pointermove', ev => {
    if (!rotating) return;
    const u = toUnit(ev);
    const dx = u[0] - lastU[0], dy = u[1] - lastU[1];
    if (Math.abs(dx) > 0.001) spinDir = dx > 0 ? 1 : -1;
    yawTarget += dx * 2.6;
    pitchTarget -= dy * 2.6;
    lastU = u;
  });
  const release = () => { rotating = false; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // ---- background: flat colour, or uploaded media over it ----
  const VS_TRI = `#version 300 es
  void main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(v*2.0-1.0,0.,1.);}`;
  const FS_BG = `#version 300 es
  precision highp float;
  uniform vec2 uRes;
  uniform vec3 uBg;
  uniform float uImgOn, uImgAspect, uCanvasA, uImgRot, uImgZoom, uImgX, uImgY, uImgFlip, uImgAlpha;
  uniform sampler2D uImg;
  vec3 bgSample(vec2 fuv, vec3 fb) {
    if (uImgOn < 0.5) return fb;
    vec2 q = fuv - 0.5;
    q.x *= uCanvasA;
    if (uImgFlip > 0.5) q.x = -q.x;
    float cr = cos(uImgRot), sr = sin(uImgRot);
    q = mat2(cr, sr, -sr, cr) * q;
    q /= max(uImgZoom, 0.05);
    q.x /= uCanvasA;
    vec2 uv = q + 0.5 - vec2(uImgX, uImgY);
    if (uImgAspect > uCanvasA) { uv.x = 0.5 + (uv.x - 0.5) * (uCanvasA / uImgAspect); }
    else { uv.y = 0.5 + (uv.y - 0.5) * (uImgAspect / uCanvasA); }
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return fb;
    return mix(fb, texture(uImg, vec2(uv.x, 1.0 - uv.y)).rgb, uImgAlpha);
  }
  out vec4 o;
  void main(){ o = vec4(bgSample(gl_FragCoord.xy / uRes, uBg), 1.0); }`;
  const progBg = mkProgram(VS_TRI, FS_BG);

  // optional background media (uploaded asset): still image or looping video
  let imgTex = null, imgAspect = 1, videoEl = null, videoReady = false, videoObjURL = null;
  const texParams = () => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const bgAsset = document.getElementById('asset-globebg');
  const bgSrc = bgAsset ? bgAsset.textContent.trim() : '';
  if (bgSrc && /^data:video\/|\.(mp4|webm|ogv|mov|m4v)(\?|#|$)/i.test(bgSrc)) {
    videoEl = document.createElement('video');
    Object.assign(videoEl, { muted: true, loop: true, autoplay: true, playsInline: true, crossOrigin: 'anonymous' });
    canvas._bgVideo = videoEl;             // shared with the cropper: it previews this exact decoder
    videoEl.addEventListener('loadeddata', () => {
      imgAspect = (videoEl.videoWidth / videoEl.videoHeight) || 1;
      imgTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, imgTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
      texParams();
      videoReady = true;
    });
    const play = () => videoEl && videoEl.play().catch(() => {});  // muted autoplay is allowed
    if (bgSrc.startsWith('data:')) {
      // <video> won't reliably load a large data: URL — feed it a blob URL instead
      fetch(bgSrc).then(r => r.blob()).then(b => {
        if (!videoEl) return;
        videoObjURL = URL.createObjectURL(b);
        videoEl.src = videoObjURL;
        play();
      }).catch(() => {});
    } else {
      videoEl.src = bgSrc;                 // http(s) URL passthrough
      play();
    }
  } else if (bgSrc) {
    const img = new Image();
    img.onload = () => {
      imgAspect = img.width / img.height;
      imgTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, imgTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      texParams();
    };
    img.src = bgSrc;
  }

  // cursor bulge state: chased pointer + eased amplitude (fades out on leave)
  let smx = 0, smy = 0, gAmp = 0, tWob = 0;
  const annAnchor = [];                    // per-callout smoothed anchor (node hops glide)
  const scratch = 512;                     // max points per polyline
  const prX = new Float32Array(scratch), prY = new Float32Array(scratch), prD = new Float32Array(scratch);

  return {
    rebuild() { rebuildGlobe(); },
    dispose() {                            // stop the video decode when the effect is torn down
      canvas._bgVideo = null;              // release the cropper's shared reference
      if (videoEl) { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); videoEl = null; }
      if (videoObjURL) { URL.revokeObjectURL(videoObjURL); videoObjURL = null; }
    },
    frame(dt, mouse) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.useProgram(progBg);
      gl.uniform2f(U(progBg, 'uRes'), canvas.width, canvas.height);
      gl.uniform3f(U(progBg, 'uBg'), ...hex(C.bg));
      gl.uniform1f(U(progBg, 'uImgOn'), C.imageOn && imgTex ? 1 : 0);
      gl.uniform1f(U(progBg, 'uImgAspect'), imgAspect);
      gl.uniform1f(U(progBg, 'uCanvasA'), canvas.width / Math.max(canvas.height, 1));
      gl.uniform1f(U(progBg, 'uImgRot'), C.imageRotate * Math.PI / 180);
      gl.uniform1f(U(progBg, 'uImgZoom'), C.imageZoom);
      gl.uniform1f(U(progBg, 'uImgX'), C.imageX);
      gl.uniform1f(U(progBg, 'uImgY'), C.imageY);
      gl.uniform1f(U(progBg, 'uImgFlip'), C.imageFlip ? 1 : 0);
      gl.uniform1f(U(progBg, 'uImgAlpha'), C.imageOpacity);
      if (videoEl && videoReady) {         // pump the current video frame
        gl.bindTexture(gl.TEXTURE_2D, imgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, imgTex);
      gl.uniform1i(U(progBg, 'uImg'), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!C.globeOn) return;

      // ---- rotation: spin (yaw, polar axis) -> axial tilt (z) -> drag pitch (x) ----
      yawTarget += dt * Math.abs(C.autoSpin) * spinDir;
      const chase = 1 - Math.exp(-dt * 12);
      yaw += (yawTarget - yaw) * chase;
      pitch += (pitchTarget - pitch) * chase;
      tWob += dt * C.wobbleSpeed * 2;
      const tiltEff = C.tilt * Math.PI / 180 + Math.sin(tWob) * C.wobbleAmp;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const ct = Math.cos(tiltEff), st = Math.sin(tiltEff);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);

      // cursor bulge: chase the pointer, ease amplitude in/out
      const present = mouse[0] < 50 && C.cursorPull !== 0;
      if (present) {
        const k = 1 - Math.exp(-dt * C.cursorEase);
        smx += (mouse[0] - smx) * k;
        smy += (mouse[1] - smy) * k;
      }
      gAmp += ((present ? 1 : 0) - gAmp) * (1 - Math.exp(-dt * 6));
      const bulge = C.cursorPull * gAmp;

      const r = C.radius, sq = C.squash, persp = C.perspective;
      const offX = C.offsetX, offY = C.offsetY;
      const zNorm = 1 / (2 * r * Math.max(1, sq));
      const dprScale = canvas.width / Math.max(canvas.clientWidth, 1);
      const fade = C.depthFade, dShrink = C.depthShrink;
      const kWidth = [C.lineWidth, C.lineWidth, C.accentWidth];
      const kColor = [hex(C.latColor), hex(C.lonColor), hex(C.accentColor)];

      const project = (dx, dy, dz, out, idx) => {
        // model -> view: squashed sphere point through yaw, tilt, pitch
        const mx0 = dx * r, my0 = dy * r * sq, mz0 = dz * r;
        const x1 = mx0 * cy + mz0 * sy, z1 = -mx0 * sy + mz0 * cy;
        let x2 = x1 * ct - my0 * st, y2 = x1 * st + my0 * ct, z2 = z1;
        let y3 = y2 * cp - z2 * sp, z3 = y2 * sp + z2 * cp, x3 = x2;
        let s = persp / Math.max(persp - z3, 0.4);
        if (bulge !== 0) {                 // swell along the surface normal near the cursor
          const d = Math.hypot(x3 * s + offX - smx, y3 * s + offY - smy);
          const u = Math.max(1 - d / C.cursorRadius, 0);
          const g = 1 + bulge * u * u * (3 - 2 * u) * 0.35;
          x3 *= g; y3 *= g; z3 *= g;
          s = persp / Math.max(persp - z3, 0.4);
        }
        out[0][idx] = x3 * s + offX;
        out[1][idx] = y3 * s + offY;
        out[2][idx] = Math.min(Math.max(z3 * zNorm + 0.5, 0), 1);
        return s;
      };
      const out = [prX, prY, prD];

      // ---- fill line instances: graticule, then rim on top ----
      let nE = 0;
      const emit = (i0, i1, width, alpha, col) => {
        if (nE >= MAX_E) return;
        segData[nE * 4] = prX[i0]; segData[nE * 4 + 1] = prY[i0];
        segData[nE * 4 + 2] = prX[i1]; segData[nE * 4 + 3] = prY[i1];
        segMeta[nE * 2] = width; segMeta[nE * 2 + 1] = alpha;
        segColor[nE * 3] = col[0]; segColor[nE * 3 + 1] = col[1]; segColor[nE * 3 + 2] = col[2];
        nE++;
      };
      for (const line of polylines) {
        if (line.kind === 2 && !C.accentOn) continue;
        const col = kColor[line.kind], base = kWidth[line.kind];
        for (let i = 0; i < line.n; i++) project(line.pts[i * 3], line.pts[i * 3 + 1], line.pts[i * 3 + 2], out, i);
        const segN = line.closed ? line.n : line.n - 1;
        for (let i = 0; i < segN; i++) {
          const j = (i + 1) % line.n;
          const depth = (prD[i] + prD[j]) * 0.5;
          emit(i, j, base * (1 - dShrink * (1 - depth)) * dprScale, C.lineOpacity * (1 - fade * (1 - depth)), col);
        }
      }
      if (C.rimOn) {
        // silhouette of a sphere under this perspective is a circle of r·d/√(d²−r²);
        // squash turns it into an ellipse that rounds back out as the pole pitches in
        const rr = r * persp / Math.sqrt(Math.max(persp * persp - r * r, 0.05));
        const ry = rr * (sq + (1 - sq) * Math.abs(sp));
        const rimCol = hex(C.rimColor), rimW = C.rimWidth * dprScale;
        for (let i = 0; i <= RIM_N; i++) {
          const a = i / RIM_N * 2 * Math.PI;
          const ex = Math.cos(a) * rr, ey = Math.sin(a) * ry;
          prX[i] = ex * ct - ey * st + offX;
          prY[i] = ex * st + ey * ct + offY;
        }
        for (let i = 0; i < RIM_N; i++) emit(i, i + 1, rimW, C.rimOpacity, rimCol);
      }

      // ---- callouts: static numbers, leader end attached to a grid node ----
      // The text is pinned in view space (no rotation, no bulge) at the
      // user-set angle/height. The leader end LATCHES onto one meridian×
      // parallel crossing and rides it in both axes as the globe rotates —
      // the horizontal leg stretches sideways, the vertical leg drops
      // exactly onto the node. When the node leaves the visible top half
      // (or drifts too far), the leader glides onto a fresh node nearby.
      const annN = C.annOn ? Math.min(Math.round(C.annCount), ANN_MAX) : 0;
      const annPos = [];
      if (annN > 0) {
        const annCol = hex(C.annLineColor);
        const annW = C.annLineWidth * dprScale;
        const rotNode = n => {               // unit node dir -> rotated view dir
          const ux = nodeDirs[n * 3], uy = nodeDirs[n * 3 + 1], uz = nodeDirs[n * 3 + 2];
          const x1 = ux * cy + uz * sy, z1 = -ux * sy + uz * cy;
          const x2 = x1 * ct - uy * st, y2 = x1 * st + uy * ct;
          return [x2, y2 * cp - z1 * sp, y2 * sp + z1 * cp];
        };
        for (let i = 1; i <= annN; i++) {
          const az = (C['ann' + i + 'Az'] || 0) * Math.PI / 180;
          const el = (C['ann' + i + 'El'] || 0) * Math.PI / 180;
          const dx = Math.cos(el) * Math.sin(az), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(az);
          // static frame: the az/el point projected WITHOUT rotation or bulge
          const mxd = dx * r, myd = dy * r * sq, mzd = dz * r;
          const sd = persp / Math.max(persp - mzd, 0.4);
          const ax0 = mxd * sd + offX, py0 = myd * sd + offY;
          const dir = ax0 - offX >= 0 ? 1 : -1;
          const tx = ax0 + dir * C.annRun, ty = py0 + C.annRise;
          // keep riding the attached node while it stays in bounds (loose
          // thresholds here, tighter ones on acquire = hysteresis, no flicker)
          let idx = annNode[i - 1] ?? -1, keep = false;
          if (idx >= 0 && idx < nodeN) {
            const v = rotNode(idx);
            keep = v[1] > 0.02 && v[2] > 0.06 && (v[0] * dx + v[1] * dy + v[2] * dz) > 0.1;
          }
          if (!keep) {                       // re-attach: best visible node near the callout
            let best = -2;
            idx = -1;
            for (let n = 0; n < nodeN; n++) {
              const v = rotNode(n);
              if (v[1] < 0.06 || v[2] < 0.12) continue;
              const score = v[0] * dx + v[1] * dy + v[2] * dz;
              if (score > best) { best = score; idx = n; }
            }
            annNode[i - 1] = idx;
          }
          if (idx >= 0) project(nodeDirs[idx * 3], nodeDirs[idx * 3 + 1], nodeDirs[idx * 3 + 2], out, 0);
          else { prX[0] = ax0; prY[0] = py0; } // degenerate grid: rest at the static point
          // chase ramps from gentle (re-attach glide) to near-rigid (riding)
          const a = annAnchor[i - 1] || (annAnchor[i - 1] = { x: prX[0], y: prY[0], k: 1 });
          if (!keep) a.k = 0;
          a.k = Math.min((a.k || 0) + dt * 2.5, 1);
          const ease = 1 - Math.exp(-dt * (4 + 26 * a.k));
          a.x += (prX[0] - a.x) * ease;
          a.y += (prY[0] - a.y) * ease;
          const footY = Math.min(a.y, ty);   // never climb past the elbow
          prX[0] = tx; prY[0] = ty;          // static text edge…
          prX[1] = a.x; prY[1] = ty;         // …horizontal stretches to above the node…
          prX[2] = a.x; prY[2] = footY;      // …vertical drops exactly onto it
          emit(0, 1, annW, 1, annCol);
          emit(1, 2, annW, 1, annCol);
          annPos.push([a.x, footY, tx, ty, dir]);
        }
      }

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(progLine);
      gl.uniform2f(U(progLine, 'uRes'), canvas.width, canvas.height);
      gl.bindVertexArray(vaoLine);
      gl.bindBuffer(gl.ARRAY_BUFFER, segBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, segData.subarray(0, nE * 4));
      gl.bindBuffer(gl.ARRAY_BUFFER, segMetaBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, segMeta.subarray(0, nE * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, segColorBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, segColor.subarray(0, nE * 3));
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nE);

      if (C.showNodes) {
        let nD = 0;
        for (let i = 0; i < nodeN && nD < MAX_D; i++) {
          const s = project(nodeDirs[i * 3], nodeDirs[i * 3 + 1], nodeDirs[i * 3 + 2], out, 0);
          dotData[nD * 4] = prX[0]; dotData[nD * 4 + 1] = prY[0];
          dotData[nD * 4 + 2] = C.nodeSize * (1 - dShrink * (1 - prD[0])) * s * dprScale;
          dotData[nD * 4 + 3] = 1 - fade * (1 - prD[0]);
          nD++;
        }
        gl.useProgram(progDot);
        gl.uniform2f(U(progDot, 'uRes'), canvas.width, canvas.height);
        gl.uniform3f(U(progDot, 'uColor'), ...hex(C.nodeColor));
        gl.uniform1f(U(progDot, 'uShape'), Math.round(C.nodeShape));
        gl.bindVertexArray(vaoDot);
        gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, dotData.subarray(0, nD * 4));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nD);
      }
      if (annN > 0) {
        // anchor dots at the surface points
        let nD = 0;
        for (const p of annPos) {
          dotData[nD * 4] = p[0]; dotData[nD * 4 + 1] = p[1];
          dotData[nD * 4 + 2] = Math.max(C.annLineWidth * 2.6, 3.5) * dprScale;
          dotData[nD * 4 + 3] = 1;
          nD++;
        }
        gl.useProgram(progDot);
        gl.uniform2f(U(progDot, 'uRes'), canvas.width, canvas.height);
        gl.uniform3f(U(progDot, 'uColor'), ...hex(C.annLineColor));
        gl.uniform1f(U(progDot, 'uShape'), 0);
        gl.bindVertexArray(vaoDot);
        gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, dotData.subarray(0, nD * 4));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nD);

        // number + label blocks at each elbow end
        rasterizeCallouts(annN, dprScale);
        const scale = 0.5 * Math.min(canvas.width, canvas.height);
        const gapU = typeStyle(C.annNumStyle)[0] * 0.16 * dprScale / scale;
        gl.useProgram(progTxt);
        gl.uniform2f(U(progTxt, 'uRes'), canvas.width, canvas.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, txtTex);
        gl.uniform1i(U(progTxt, 'uTex'), 0);
        gl.bindVertexArray(vaoTxt);
        for (let i = 0; i < annN; i++) {
          const rc = txtRects[i];
          if (!rc) continue;
          const p = annPos[i];
          gl.uniform2f(U(progTxt, 'uPos'), p[2] + p[4] * gapU, p[3]);
          gl.uniform2f(U(progTxt, 'uSizePx'), rc.w, rc.h);
          gl.uniform1f(U(progTxt, 'uAlignX'), p[4] > 0 ? 0 : 1);
          gl.uniform4f(U(progTxt, 'uUV'),
            rc.x / txtCv.width, rc.y / txtCv.height,
            (rc.x + rc.w) / txtCv.width, (rc.y + rc.h) / txtCv.height);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      gl.bindVertexArray(null);
    },
  };
}
