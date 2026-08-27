function createEffect(canvas, C) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, desynchronized: true, powerPreference: 'high-performance' });
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

  // ==================== crowd: a murmuration that gathers into a formation ====================
  // Hundreds of soft points stand in for an audience. Idle, they flock in a slow
  // consensus current; hovering recruits the nearest into a formation (the mascot
  // by default) that follows the pointer; clicking or leaving releases it as small
  // groups that travel outward before rejoining the flock. CPU simulation over a
  // spatial hash, one instanced SDF-dot draw per frame. Positions live in CSS px.

  const TAU = Math.PI * 2, GA = 2.399963229728653;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  function rng(seed) { let a = seed | 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function ih(i, j) { let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); n ^= n >>> 16; return (n >>> 0) / 4294967296; }
  function vnoise(x, y) { const xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi; const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); return lerp(lerp(ih(xi, yi), ih(xi + 1, yi), u), lerp(ih(xi, yi + 1), ih(xi + 1, yi + 1), u), v); }
  const _c = [0, 0];
  function curl(x, y, t) {                       // divergence-free drift field, unit-ish magnitude
    const scale = 260, s = 1 / scale, e = 1.5;
    const f = (px, py) => vnoise(px * s + t * 0.045, py * s + 37.0) + 0.5 * vnoise(px * s * 2.3 + 91.0, py * s * 2.3 - t * 0.03);
    const dx = f(x + e, y) - f(x - e, y), dy = f(x, y + e) - f(x, y - e);
    const cx = dy / (2 * e), cy = -dx / (2 * e);
    const m = Math.hypot(cx, cy) || 1e-9; const k = Math.tanh(m * scale * 0.6) / m;
    _c[0] = cx * k; _c[1] = cy * k; return _c;
  }
  class Grid {
    constructor(cell) { this.cell = cell; this.map = new Map(); }
    build(pts, idx) { this.map.clear(); const c = this.cell; for (const i of idx) { const p = pts[i]; const key = Math.floor(p.x / c) * 73856 + Math.floor(p.y / c); let a = this.map.get(key); if (!a) { a = []; this.map.set(key, a); } a.push(i); } }
    near(x, y, fn) { const c = this.cell; const gx = Math.floor(x / c), gy = Math.floor(y / c); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = this.map.get((gx + i) * 73856 + gy + j); if (a) for (let k = 0; k < a.length; k++) fn(a[k]); } }
  }
  // uniform stipple inside a shape, in random order: the first K samples always cover the whole shape
  function stipple(inside, seed, want) {
    const r = rng(seed); const S = []; let tries = 0, acc = 0;
    while (S.length < want && tries < 80000) { tries++; const x = r() * 2 - 1, y = r() * 2 - 1; const k = inside(x, y); if (k < 0) continue; acc++; if (k === 2) continue; S.push([x, y, k]); }
    return { S, areaFrac: Math.max(0.2, acc / tries * 4) };
  }

  // ---- the mascot (pal-standard.svg): body, eyes, smile, smile highlight ----
  const PAL = {
    body: ['M0 998C0 446.82 446.82 0 998 0C1549.18 0 1996 446.82 1996 998V1714.53C1996 1869.98 1869.98 1996 1714.53 1996H281.465C126.016 1996 0 1869.98 0 1714.53V998Z', 202, 202],
    eye1: ['M750.604 888.966L784.4 940.523C830.18 1010.36 750.768 1094.38 678.451 1052.63C513.631 957.473 457.149 746.695 552.317 581.859C593.963 509.727 704.423 542.407 700.111 625.585L696.772 689.985C693.125 760.348 711.98 830.043 750.604 888.966Z', 202, 361],
    eye2: ['M412.168 979.695L445.383 1030.92C490.376 1100.3 411.246 1184.49 339.811 1143.24C177 1049.24 122.149 839.407 217.317 674.571C258.962 602.439 368.239 634.437 363.528 717.384L359.88 781.605C355.894 851.773 374.208 921.156 412.168 979.695Z', 202, 361],
    mouth: ['M409.173 773.183L286.996 835.116C121.496 919.011 180.895 1170.01 366.233 1170.01C788.647 1170.01 1131.12 825.667 1131.12 400.893C1131.12 215.01 882.537 154.916 798.517 320.487L733.466 448.679C662.391 588.741 548.805 702.401 409.173 773.183Z', 518, 859],
    hi: ['M870.737 389.282C933.168 425.328 954.559 505.165 918.514 567.597C882.468 630.028 802.63 651.419 740.199 615.374L657.885 567.841C686.64 530.821 712.012 490.97 733.47 448.684L787.867 341.451L870.737 389.282Z', 518, 859],
  };
  function spread(arr) { return arr.map((v, i) => [((i * 0.6180339887498949) % 1), v]).sort((a, b) => a[0] - b[0]).map(x => x[1]); }
  function shuffle(arr, seed) { const r = rng(seed); for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; }
  // merge ordered lists so each advances at the same fraction — the pal fills in evenly across its parts
  function mergeProportional(lists) {
    const out = []; const idx = lists.map(() => 0); const total = lists.reduce((a, l) => a + l.length, 0);
    for (let n = 0; n < total; n++) { let best = -1, bf = 2; for (let i = 0; i < lists.length; i++) { if (idx[i] >= lists[i].length) continue; const f = idx[i] / lists[i].length; if (f < bf) { bf = f; best = i; } } out.push(lists[best][idx[best]++]); }
    return out;
  }
  // geometry in unit space (-1..1 over the 1996px body box): point-in-path tests, contours, lattices
  let geo = null;
  function getGeo() {
    if (geo) return geo;
    const ctx = document.createElement('canvas').getContext('2d');
    const P = {}; for (const k in PAL) P[k] = new Path2D(PAL[k][0]);
    const inP = (k, x, y) => ctx.isPointInPath(P[k], x - PAL[k][1], y - PAL[k][2]);
    // -1 outside, 0 body, 1 feature (eyes / smile), 2 hole (smile highlight)
    const classify = (nx, ny) => { const x = 1200 + nx * 998, y = 1200 + ny * 998; if (!inP('body', x, y)) return -1; if (inP('hi', x, y)) return 2; if (inP('eye1', x, y) || inP('eye2', x, y) || inP('mouth', x, y)) return 1; return 0; };
    const NS = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('aria-hidden', 'true'); svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'; document.body.appendChild(svg);
    const paths = {}; for (const k in PAL) { const el = document.createElementNS(NS, 'path'); el.setAttribute('d', PAL[k][0]); svg.appendChild(el); paths[k] = el; }
    const contour = (k, n) => { const el = paths[k]; const L = el.getTotalLength(); const out = []; for (let i = 0; i < n; i++) { const pt = el.getPointAtLength(i / n * L); out.push([(pt.x + PAL[k][1] - 1200) / 998, (pt.y + PAL[k][2] - 1200) / 998]); } return out; };
    const perim = k => paths[k].getTotalLength() / 998;
    const rim = (nx, ny, w) => { for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; if (classify(nx + Math.cos(a) * w, ny + Math.sin(a) * w) < 0) return true; } return false; };
    const hexGrid = (p, jitter, seed) => { const r = rng(seed); const out = []; const rowH = p * 0.866; for (let row = -Math.ceil(1 / rowH) - 1; row <= Math.ceil(1 / rowH) + 1; row++) for (let col = -Math.ceil(1 / p) - 1; col <= Math.ceil(1 / p) + 1; col++) { const x = (col + (row & 1 ? 0.5 : 0)) * p + (r() - 0.5) * p * jitter, y = row * rowH + (r() - 0.5) * p * jitter; if (x < -1.05 || x > 1.05 || y < -1.05 || y > 1.05) continue; out.push([x, y]); } return out; };
    return (geo = { classify, contour, perim, rim, hexGrid, svg });
  }
  // pal samplers: build(h) -> ordered samples [x, y, kind, radiusPx] for a pal of half-height h px.
  // kind 0 = body (participant colour), 1 = feature (dark). The order is the fill order.
  const PAL_STYLES = ['outline', 'beads', 'solid', 'emphasis', 'noise'];
  const SAMPLERS = {
    // dots along the contour; eyes and smile as solid masses; empty interior
    outline(h) {
      const g = getGeo(); const nb = Math.round(g.perim('body') * h / 6.2);
      const body = spread(g.contour('body', nb).map(s => [s[0], s[1], 0, 2.5]));
      const feat = g.hexGrid(5.4 / h, 0.18, 3).filter(s => g.classify(s[0], s[1]) === 1).map(s => [s[0], s[1], 1, 2.6]);
      return mergeProportional([body, shuffle(feat, 5)]);
    },
    // one big dot per hex cell, ~17 across
    beads(h) {
      const g = getGeo(); const p = 0.118; const cells = g.hexGrid(p, 0, 1).map(s => [s[0], s[1], g.classify(s[0], s[1])]).filter(s => s[2] === 0 || s[2] === 1);
      const r = p * h * 0.36; return shuffle(cells.map(s => [s[0], s[1], s[2], r]), 11);
    },
    // jittered hex fill with dots wide enough to overlap into a flat mass; rim first
    solid(h) {
      const g = getGeo(); const cells = g.hexGrid(8 / h, 0.3, 2).map(s => [s[0], s[1], g.classify(s[0], s[1])]).filter(s => s[2] === 0 || s[2] === 1);
      const w = 7 / h; const rim = cells.filter(s => g.rim(s[0], s[1], w)), inner = cells.filter(s => !g.rim(s[0], s[1], w));
      return mergeProportional([shuffle(rim, 7), shuffle(inner, 8)]).map(s => [s[0], s[1], s[2], 4.7]);
    },
    // rim band and face kept and drawn larger; interior thinned and small
    emphasis(h) {
      const g = getGeo(); const r = rng(9); const w = 7 / h; const rim = [], feat = [], inner = [];
      for (const s of g.hexGrid(6 / h, 0.35, 4)) { const k = g.classify(s[0], s[1]); if (k < 0 || k === 2) continue; if (k === 1) feat.push([s[0], s[1], 1, 3.1]); else if (g.rim(s[0], s[1], w)) rim.push([s[0], s[1], 0, 2.9]); else if (r() < 0.32) inner.push([s[0], s[1], 0, 1.8]); }
      return mergeProportional([shuffle(rim, 12), shuffle(feat, 13)]).concat(shuffle(inner, 14));
    },
    // Poisson-disc (Bridson) spacing, tighter inside the face
    noise(h) {
      const g = getGeo(); const rb = 7.4 / h, rf = 5.2 / h; const cell = rf / Math.SQRT2; const n = Math.ceil(2 / cell) + 2; const grid = new Int32Array(n * n).fill(-1);
      const r = rng(31); const pts = []; const active = []; const radius = k => k === 1 ? rf : rb;
      const ok = (x, y, rr) => { const gx = Math.floor((x + 1) / cell), gy = Math.floor((y + 1) / cell); const R = Math.ceil(rb / cell); for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) { const xx = gx + i, yy = gy + j; if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue; const q = grid[xx * n + yy]; if (q < 0) continue; const p = pts[q]; if (Math.hypot(p[0] - x, p[1] - y) < Math.max(rr, radius(p[2]))) return false; } return true; };
      const add = (x, y, k) => { pts.push([x, y, k, k === 1 ? 3.0 : 2.6]); grid[Math.floor((x + 1) / cell) * n + Math.floor((y + 1) / cell)] = pts.length - 1; active.push(pts.length - 1); };
      for (const s of [[0, -0.3], [-0.35, -0.2], [0.3, -0.2], [0, 0.35], [-0.6, 0.6], [0.6, 0.6]]) { const k = g.classify(s[0], s[1]); if (k === 0 || k === 1) add(s[0], s[1], k); }
      let guard = 0;
      while (active.length && guard++ < 200000) {
        const ai = Math.floor(r() * active.length); const p = pts[active[ai]]; let placed = false;
        for (let t = 0; t < 24; t++) { const rr0 = radius(p[2]); const a = r() * TAU, d = rr0 * (1 + r()); const x = p[0] + Math.cos(a) * d, y = p[1] + Math.sin(a) * d; if (x < -1 || x > 1 || y < -1 || y > 1) continue; const k = g.classify(x, y); if (k < 0 || k === 2) continue; if (ok(x, y, radius(k))) { add(x, y, k); placed = true; break; } }
        if (!placed) { active[ai] = active[active.length - 1]; active.pop(); }
      }
      return shuffle(pts, 32);
    },
  };
  const palCache = new Map();
  let palFit = { key: '', h: 0 };
  function palH() {
    const cap = Math.floor(S.pts.length * C.share); const key = C.palStyle + ':' + C.palSize + ':' + cap;
    if (palFit.key === key) return palFit.h;
    let h = C.palSize; for (let i = 0; i < 40 && h > 20 && palSamples(h).length > cap; i++) h -= 5;
    palFit = { key, h: Math.max(20, h) }; return palFit.h;
  }
  function palSamples(h) {
    const style = PAL_STYLES[clamp(Math.round(C.palStyle), 0, PAL_STYLES.length - 1)]; h = Math.max(20, Math.round(h / 5) * 5);
    const key = style + ':' + h; let v = palCache.get(key); if (!v) { v = SAMPLERS[style](h); palCache.set(key, v); } return v;
  }

  // ==================== simulation state ====================
  const S = {
    W: 1, H: 1, t: 0, pts: [], all: [], rec: [], groups: [], center: [0, 0], cvel: [0, 0],
    gather: null, cool: 0, pv: [0, 0], lastPtr: null, rbudget: 0, grid: new Grid(48),
    ptr: { x: 0, y: 0, active: false, click: false }, fname: -1, trail: null, E: null, HEX: null,
  };
  const _t = [0, 0];
  const FNAMES = ['mascot', 'ring', 'trail', 'emblem', 'blob', 'hex', 'swarm'];

  function buildCrowd() {
    const r = rng(C.seed * 7919 + 13); const W = S.W, H = S.H; S.pts = [];
    const N = Math.round(C.count);
    for (let i = 0; i < N; i++) {
      const p = { x: r() * W, y: r() * H, hx: 0, hy: 0, vx: 0, vy: 0, role0: 1, fk: false, sz: 2, sv: 0, tsz: -1, al: 0.7, part: 0, st: 0, k: 0, g: null, ox: 0, oy: 0, seed: r(), hov: 0 };
      p.hx = p.x; p.hy = p.y; const a = r() * TAU; p.vx = Math.cos(a) * 20; p.vy = Math.sin(a) * 20;
      const ink = r() < C.inkShare; p.role0 = ink ? 0 : 1;
      // size: a per-role mean plus a signed spread; sizeVar scales the spread
      // live (1 = the stock look, 0 = every point the same size)
      const u = r(); p.sz = ink ? 2.0 : 2.15; p.sv = (u - 0.5) * (ink ? 1.0 : 1.5);
      p.al = ink ? 0.78 + r() * 0.2 : 0.42 + r() * 0.3;
      S.pts.push(p);
    }
    S.all = S.pts.map((_, i) => i);
    S.rec = []; S.groups = []; S.gather = null; S.rbudget = 0; S.cool = 0; S.trail = null;
  }
  function resizeCrowd(W, H) { const sx = W / S.W, sy = H / S.H; for (const p of S.pts) { p.x *= sx; p.y *= sy; p.hx *= sx; p.hy *= sy; } S.W = W; S.H = H; }

  // ---- formation strategies: where recruit k of K goes, how the formation splits on release ----
  const Fm = {
    // 0 · mascot — the pal at a fixed size, filled in sampler order; small copies on release
    mascot: {
      follow: (dt, ptr) => followSpring(dt, ptr, 80, 14),
      maxK: () => palSamples(palH()).length,
      standoff: () => palH() * 1.45 + 30,
      damping: () => 17 * Math.sqrt(C.stiffness / 90),   // ζ ≈ 0.9 — lands without wobble
      target(p, k, K, o) {
        const h = palH(); const L = palSamples(h); const s = L[k % L.length]; p.fk = s[2] === 1; p.tsz = s[3];
        const a = clamp(S.cvel[0] * 0.0009 * C.lean, -0.3, 0.3), cs = Math.cos(a), sn = Math.sin(a);
        const x = s[0] * h, y = s[1] * h;
        o[0] = S.center[0] + x * cs - y * sn; o[1] = S.center[1] + x * sn + y * cs; return o;
      },
      split(m) {
        const out = splitAngular(m, C.groups, S.center); const full = Math.max(1, maxK());
        for (const g of out) {
          g.dist = (190 + 120 * hash(g.gi + S.t)) * C.travel; g.dur = (2.3 + 0.5 * hash(g.gi * 2 + S.t)) * C.duration;
          if (C.copies) { g.tight = 1; g.rot = 0; g.reshape = g => { const h = palH() * Math.sqrt(g.members.length / full) * 1.05; const L = palSamples(h); g.members.forEach((i, mi) => { const p = S.pts[i]; const s = L[mi % L.length]; p.ox = s[0] * h; p.oy = s[1] * h; p.fk = s[2] === 1; p.tsz = s[3]; }); }; }
        }
        return out;
      },
    },
    // 1 · ring — annulus around a hollow centre
    ring: {
      target(p, k, K, o) {
        const A = 58 * C.scale, r0 = 30 * Math.sqrt(C.scale); const r1 = Math.sqrt(r0 * r0 + K * A / Math.PI);
        const rr = Math.sqrt(r0 * r0 + hash(k * 1.7 + 0.3) * (r1 * r1 - r0 * r0)); const a = k * GA + S.t * 0.25 * C.spin;
        o[0] = S.center[0] + Math.cos(a) * rr; o[1] = S.center[1] + Math.sin(a) * rr; return o;
      },
    },
    // 2 · trail — a widening tail along the pointer's path
    trail: {
      start(ptr) { S.trail = [{ x: ptr.x, y: ptr.y, l: 0 }]; },
      gather(dt, ptr) {
        const tr = S.trail; const h = tr[tr.length - 1]; const d = Math.hypot(ptr.x - h.x, ptr.y - h.y);
        if (d > 1.5) { tr.push({ x: ptr.x, y: ptr.y, l: h.l + d }); const L = h.l + d; while (tr.length > 2 && L - tr[1].l > 300) tr.shift(); }
      },
      at(d, o) {
        const tr = S.trail; const L = tr[tr.length - 1].l; const target = L - d;
        if (target <= tr[0].l) { o[0] = tr[0].x; o[1] = tr[0].y; o[2] = 1; o[3] = 0; o[4] = tr[0].l - target; return o; }
        for (let i = tr.length - 1; i > 0; i--) { const a = tr[i - 1], b = tr[i]; if (target >= a.l) { const u = (target - a.l) / ((b.l - a.l) || 1); o[0] = lerp(a.x, b.x, u); o[1] = lerp(a.y, b.y, u); const tx = b.x - a.x, ty = b.y - a.y, m = Math.hypot(tx, ty) || 1; o[2] = tx / m; o[3] = ty / m; o[4] = 0; return o; } }
        o[0] = tr[0].x; o[1] = tr[0].y; o[2] = 1; o[3] = 0; o[4] = 0; return o;
      },
      target(p, k, K, o) {
        if (!S.trail) { o[0] = S.center[0]; o[1] = S.center[1]; return o; }
        const s = (k + 0.5) / Math.max(K, 1); const d = s * 300; const q = Fm.trail.at(d, Fm.trail._q || (Fm.trail._q = [0, 0, 0, 0, 0]));
        if (q[4] > 0) { const r = Math.sqrt(q[4] * 9 * C.scale) + hash(k) * 5; const a = k * GA; o[0] = q[0] + Math.cos(a) * r; o[1] = q[1] + Math.sin(a) * r; }
        else { const w = (4 + 40 * s) * Math.sqrt(C.scale); const lat = (hash(k * 2.1 + 0.7) * 2 - 1) * w; o[0] = q[0] - q[3] * lat; o[1] = q[1] + q[2] * lat; }
        return o;
      },
      headDir() {
        const tr = S.trail; const h = tr[tr.length - 1]; let i = tr.length - 1; while (i > 0 && h.l - tr[i].l < 24) i--;
        const dx = h.x - tr[i].x, dy = h.y - tr[i].y; const m = Math.hypot(dx, dy); if (m < 1) { const a = hash(S.t) * TAU; return [Math.cos(a), Math.sin(a)]; } return [dx / m, dy / m];
      },
      split(m) {
        const G = Math.round(C.groups); const sorted = m.slice().sort((a, b) => S.pts[a].k - S.pts[b].k); const hd = S.trail ? Fm.trail.headDir() : [1, 0]; const n = Math.ceil(sorted.length / G); const out = [];
        for (let gi = 0; gi < G; gi++) { const mem = sorted.slice(gi * n, (gi + 1) * n); if (!mem.length) continue; const c = centroid(mem); const fan = (gi - (G - 1) / 2) * 0.42; const cs = Math.cos(fan), sn = Math.sin(fan);
          out.push({ gi, members: mem, cx: c[0], cy: c[1], dx: hd[0] * cs - hd[1] * sn, dy: hd[0] * sn + hd[1] * cs, dist: (200 + 45 * (G - gi)) * C.travel, tight: 0.55, curve: (hash(gi * 4.4 + S.t) - 0.5) * 60 }); }
        return out;
      },
    },
    // 3 · emblem — a stippled rosette with as many arms as release groups
    emblem: {
      samples() {
        const G = Math.round(C.groups);
        if (!S.E || S.E.G !== G) { const rStar = a => 0.48 + 0.52 * Math.pow(0.5 + 0.5 * Math.cos(G * a), 0.75); S.E = stipple((x, y) => { const rr = Math.hypot(x, y); if (rr > 1 || rr < 0.17) return -1; return rr < rStar(Math.atan2(y, x)) ? 0 : -1; }, 77 + G, 700); S.E.G = G; }
        return S.E;
      },
      rot() { return (S.t * 0.18 + (S.gather ? S.gather.dist : 0) * 0.0025) * C.spin; },
      target(p, k, K, o) {
        const E = Fm.emblem.samples(); const R = Math.sqrt(Math.max(K, 8) * 54 * C.scale / E.areaFrac); const rot = Fm.emblem.rot(); const s = E.S[k % E.S.length]; const cs = Math.cos(rot), sn = Math.sin(rot);
        o[0] = S.center[0] + R * (s[0] * cs - s[1] * sn); o[1] = S.center[1] + R * (s[0] * sn + s[1] * cs); return o;
      },
      split(m) {
        const G = Math.round(C.groups), rot = Fm.emblem.rot(); const buckets = Array.from({ length: G }, () => []);
        for (const i of m) { const p = S.pts[i]; const a = Math.atan2(p.y - S.center[1], p.x - S.center[0]) - rot; let j = Math.round(a / TAU * G) % G; if (j < 0) j += G; buckets[j].push(i); }
        const out = []; buckets.forEach((mem, gi) => { if (!mem.length) return; const c = centroid(mem); const a = rot + gi / G * TAU; out.push({ gi, members: mem, cx: c[0], cy: c[1], dx: Math.cos(a), dy: Math.sin(a), tight: 0.8, dist: (210 + 40 * hash(gi + S.t)) * C.travel, curve: (hash(gi * 2.2 + S.t) - 0.5) * 50 }); });
        return out;
      },
    },
    // 4 · blob — a liquid silhouette that lags, stretches and pinches into droplets
    blob: {
      follow: (dt, ptr) => followSpring(dt, ptr, 110, 13),
      target(p, k, K, o) {
        const Rk = Math.sqrt(Math.max(K, 6) * 60 * C.scale / Math.PI); const rr = Math.sqrt(hash(k * 3.1 + 0.2)) * Rk; const a = k * GA;
        let ox = Math.cos(a) * rr, oy = Math.sin(a) * rr; const vx = S.cvel[0], vy = S.cvel[1]; const m = Math.hypot(vx, vy);
        if (m > 1) { const ux = vx / m, uy = vy / m; const s = 1 + Math.min(m / 420, 1.3); const along = ox * ux + oy * uy, perp = -ox * uy + oy * ux; const al = along * s - m * 0.06, pe = perp / Math.sqrt(s); ox = al * ux - pe * uy; oy = al * uy + pe * ux; }
        o[0] = S.center[0] + ox; o[1] = S.center[1] + oy; return o;
      },
      after(dt) { const idx = []; for (let i = 0; i < S.pts.length; i++) if (S.pts[i].st > 0) idx.push(i); if (idx.length) repel(idx, 7 * Math.sqrt(C.scale), 2600, dt); },
      split(m) {
        let ax = S.cvel[0], ay = S.cvel[1]; let mm = Math.hypot(ax, ay); if (mm < 20) { ax = S.pv[0]; ay = S.pv[1]; mm = Math.hypot(ax, ay); } if (mm < 5) { const a = hash(S.t) * TAU; ax = Math.cos(a); ay = Math.sin(a); mm = 1; } ax /= mm; ay /= mm;
        const G = Math.round(C.groups); const proj = i => (S.pts[i].x - S.center[0]) * ax + (S.pts[i].y - S.center[1]) * ay;
        const sorted = m.slice().sort((a, b) => proj(a) - proj(b)); const n = Math.ceil(sorted.length / G); const out = [];
        for (let gi = 0; gi < G; gi++) { const mem = sorted.slice(gi * n, (gi + 1) * n); if (!mem.length) continue; const c = centroid(mem); const fan = (gi - (G - 1) / 2) * 0.16; const cs = Math.cos(fan), sn = Math.sin(fan);
          out.push({ gi, members: mem, cx: c[0], cy: c[1], dx: ax * cs - ay * sn, dy: ax * sn + ay * cs, dist: (120 + 60 * gi) * C.travel, tight: 0.85, curve: (hash(gi * 3.1 + S.t) - 0.5) * 30, dur: (2.1 + 0.15 * gi) * C.duration,
            reshape: g => { const Rg = Math.sqrt(g.members.length * 52 * C.scale / Math.PI); g.members.forEach((i, mi) => { const p = S.pts[i]; const rr = Math.sqrt((mi + 0.5) / g.members.length) * Rg; const a = mi * GA; p.ox = Math.cos(a) * rr; p.oy = Math.sin(a) * rr; }); } }); }
        return out;
      },
    },
    // 5 · hex — a tightly packed hexagonal cluster; wedges glide out
    hex: {
      cells() {
        if (S.HEX) return S.HEX;
        const H = [[0, 0]]; const dirs = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
        for (let ring = 1; ring < 30; ring++) { let q = 0, rr = -ring; for (let side = 0; side < 6; side++) for (let j = 0; j < ring; j++) { H.push([q, rr]); q += dirs[side][0]; rr += dirs[side][1]; } }
        return (S.HEX = H);
      },
      target(p, k, K, o) {
        const HX = Fm.hex.cells(); const h = HX[Math.min(k, HX.length - 1)]; const sp = 8.6 * Math.sqrt(C.scale); const x = sp * (h[0] + h[1] / 2), y = sp * 0.866 * h[1]; const a = S.t * 0.2 * C.spin, cs = Math.cos(a), sn = Math.sin(a);
        o[0] = S.center[0] + x * cs - y * sn; o[1] = S.center[1] + x * sn + y * cs; return o;
      },
      split(m) { const out = splitAngular(m, C.groups, S.center); for (const g of out) { g.tight = 0.92; g.dist = (130 + 60 * hash(g.gi + S.t)) * C.travel; g.dur = (1.7 + 0.3 * hash(g.gi * 2 + S.t)) * C.duration; } return out; },
    },
    // 6 · swarm — no target shape: the recruits flock the pointer
    swarm: {
      swarm(p, tx, ty, st, g, maxV, dt) {
        let dx = tx - p.x, dy = ty - p.y; const d = Math.hypot(dx, dy) || 1; const sp = Math.min(d * 4, maxV); const dvx = dx / d * sp, dvy = dy / d * sp;
        let ax = (dvx - p.vx) * 4, ay = (dvy - p.vy) * 4; let sx = 0, sy = 0, avx = 0, avy = 0, n = 0;
        S.grid.near(p.x, p.y, j => { const q = S.pts[j]; if (q === p || q.st !== st || (g && q.g !== g)) return; const ex = q.x - p.x, ey = q.y - p.y; const e2 = ex * ex + ey * ey; if (e2 > 900) return; n++; avx += q.vx; avy += q.vy; if (e2 < 100 && e2 > 1e-4) { const e = Math.sqrt(e2); const f = (1 - e / 10) / e; sx -= ex * f; sy -= ey * f; } });
        if (n) { ax += sx * 900 + (avx / n - p.vx) * 1.2; ay += sy * 900 + (avy / n - p.vy) * 1.2; }
        const side = hash(p.seed * 31) < 0.5 ? 1 : -1; ax += -dy / d * 70 * side * Math.min(1, d / 40); ay += dx / d * 70 * side * Math.min(1, d / 40);
        p.vx += ax * dt; p.vy += ay * dt; clampSpeed(p, 20, maxV, dt); p.x += p.vx * dt; p.y += p.vy * dt;
      },
      stepRec(p, dt) { Fm.swarm.swarm(p, S.center[0], S.center[1], 1, null, 280, dt); },
      stepLaunched(p, g, dt) { Fm.swarm.swarm(p, g.cx, g.cy, 2, g, 230, dt); },
      split(m) { const out = splitAngular(m, C.groups, S.center); for (const g of out) { g.dist = (230 + 60 * hash(g.gi + S.t)) * C.travel; g.dur = (2.3 + 0.4 * hash(g.gi * 2 + S.t)) * C.duration; g.curve = (hash(g.gi * 5 + S.t) - 0.5) * 160; } return out; }
    },
  };
  let F = Fm.mascot;

  // ---- shared mechanics ----
  const maxK = () => { const cap = Math.floor(S.pts.length * C.share); return F.maxK ? Math.min(cap, F.maxK()) : cap; };
  const captureR = t => lerp(C.captureRadius * 0.4, C.captureRadius, Math.min(t / 3, 1));
  function followLerp(dt, ptr) { if (S.gather) { const a = Math.min(1, dt * 9 * C.follow); S.center[0] += (ptr.x - S.center[0]) * a; S.center[1] += (ptr.y - S.center[1]) * a; } }
  function followSpring(dt, ptr, k, d) { if (S.gather) { k *= C.follow; d *= Math.sqrt(C.follow); S.cvel[0] += ((ptr.x - S.center[0]) * k - S.cvel[0] * d) * dt; S.cvel[1] += ((ptr.y - S.center[1]) * k - S.cvel[1] * d) * dt; S.center[0] += S.cvel[0] * dt; S.center[1] += S.cvel[1] * dt; } }
  function recruit(dt, ptr) {
    const K = S.rec.length, max = maxK(); if (K >= max) return;
    const R = captureR(S.gather.t);
    S.rbudget += (S.gather.t < 1e-6 ? 30 : C.recruitRate * dt);
    let n = Math.floor(S.rbudget); if (n <= 0) return; S.rbudget -= n; n = Math.min(n, max - K);
    const cand = [];
    for (let i = 0; i < S.pts.length; i++) { const p = S.pts[i]; if (p.st !== 0) continue; const d = (p.x - ptr.x) ** 2 + (p.y - ptr.y) ** 2; if (d < R * R) cand.push([d, i]); }
    cand.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < n && j < cand.length; j++) { const p = S.pts[cand[j][1]]; p.st = 1; p.k = S.rec.length; S.rec.push(cand[j][1]); }
  }
  function clampSpeed(p, vmin, vmax, dt) { const s = Math.hypot(p.vx, p.vy) || 1e-6; const target = clamp(s, vmin, vmax); const k = lerp(s, target, Math.min(1, dt * 6)) / s; p.vx *= k; p.vy *= k; }
  const standoff = () => (F.standoff ? F.standoff() : Math.sqrt(S.rec.length * 60 * C.scale / Math.PI) * 1.35 + 34);
  // idle: boids over the spatial hash, drifting on the curl field, weakly drawn to the pointer
  function stepFree(p, dt, ptr) {
    const nr = C.neighbor, sr = nr * 0.42; let ax = 0, ay = 0, avx = 0, avy = 0, cx = 0, cy = 0, n = 0, sx = 0, sy = 0;
    S.grid.near(p.x, p.y, j => { const q = S.pts[j]; if (q === p || q.st !== 0) return; const dx = q.x - p.x, dy = q.y - p.y; const d2 = dx * dx + dy * dy; if (d2 > nr * nr) return; n++; avx += q.vx; avy += q.vy; cx += dx; cy += dy; if (d2 < sr * sr) { const d = Math.sqrt(d2) || 1; const f = (1 - d / sr) / d; sx -= dx * f; sy -= dy * f; } });
    if (n) { avx /= n; avy /= n; cx /= n; cy /= n; ax += (avx - p.vx) * 1.6 * C.align + cx * 0.5 * C.cohesion + sx * 140 * C.separation; ay += (avy - p.vy) * 1.6 * C.align + cy * 0.5 * C.cohesion + sy * 140 * C.separation; }
    const c = curl(p.x, p.y, S.t); ax += c[0] * C.current; ay += c[1] * C.current;
    { const hx = p.hx - p.x, hy = p.hy - p.y; const hd = Math.hypot(hx, hy); if (hd > 40) { const f = Math.min(hd * 0.25, 40) / hd * (S.gather ? 0.45 : 1) * C.spread; ax += hx * f; ay += hy * f; } }
    if (ptr.active) { const dx = ptr.x - p.x, dy = ptr.y - p.y, d2 = dx * dx + dy * dy, R = C.hoverRadius; if (d2 < R * R) { const d = Math.sqrt(d2) || 1; const f = 1 - d / R; ax += dx / d * C.hoverPull * f; ay += dy / d * C.hoverPull * f; p.hov = Math.max(p.hov, 0.3 * f); } }
    if (S.gather) {                                    // the audience gathers around the moment, at a standoff
      const dx = S.center[0] - p.x, dy = S.center[1] - p.y; const d = Math.hypot(dx, dy) || 1; const so = standoff();
      if (d > so) { const f = Math.min(1, (d - so) / 220); ax += dx / d * 48 * f; ay += dy / d * 48 * f; }
      else { const f = 1 - d / so; ax -= dx / d * 90 * f; ay -= dy / d * 90 * f; }
    }
    p.vx += ax * dt; p.vy += ay * dt; clampSpeed(p, C.flockSpeed * 0.25, C.flockSpeed, dt); p.x += p.vx * dt; p.y += p.vy * dt; wrap(p);
  }
  function wrap(p) { const m = 6, W = S.W, H = S.H; if (p.x < -m) { p.x += W + 2 * m; p.hx = p.x; } else if (p.x > W + m) { p.x -= W + 2 * m; p.hx = p.x; } if (p.y < -m) { p.y += H + 2 * m; p.hy = p.y; } else if (p.y > H + m) { p.y -= H + 2 * m; p.hy = p.y; } }
  function spring(p, tx, ty, k, d, dt) { p.vx += ((tx - p.x) * k - p.vx * d) * dt; p.vy += ((ty - p.y) * k - p.vy * d) * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
  function stepRec(p, dt) {
    if (F.stepRec) return F.stepRec(p, dt);
    const T = F.target(p, p.k, S.rec.length, _t); const k = C.stiffness, d = F.damping ? F.damping() : 11 * Math.sqrt(k / 70);
    spring(p, T[0], T[1], k, d, dt);
  }
  function stepLaunched(p, g, dt) {
    if (F.stepLaunched) return F.stepLaunched(p, g, dt);
    const u = clamp(g.t / g.dur, 0, 1); const e = 1 - Math.pow(1 - u, 2); const sc = lerp(1, g.tight, e);
    const a = g.rot * g.t, cs = Math.cos(a), sn = Math.sin(a); const ox = p.ox * sc, oy = p.oy * sc;
    const c = curl(p.x, p.y, S.t);
    spring(p, g.cx + ox * cs - oy * sn + c[0] * 6, g.cy + ox * sn + oy * cs + c[1] * 6, 55, 9.5, dt);
  }
  function moveGroup(g) {
    const u = clamp(g.t / g.dur, 0, 1); const e = 1 - Math.pow(1 - u, 3); const d = g.dist * e; const s = Math.sin(u * Math.PI) * g.curve;
    g.cx = clamp(g.c0x + g.dx * d + g.px * s, 30, S.W - 30); g.cy = clamp(g.c0y + g.dy * d + g.py * s, 30, S.H - 30);
  }
  function release(ptr) {
    if (!S.rec.length) return;
    const members = S.rec; S.rec = []; S.rbudget = 0;
    if (members.length < 24) { for (const i of members) { const p = S.pts[i]; p.st = 0; p.g = null; } return; }
    const groups = F.split ? F.split(members, ptr) : splitAngular(members, C.groups, S.center);
    for (const g of groups) {
      if (!g.members.length) continue;
      const h = g.gi * 3.3 + S.t;
      g.t = 0; g.dur = g.dur ?? (1.9 + 0.5 * hash(h)) * C.duration; g.tight = g.tight ?? C.tighten; g.rot = g.rot ?? ((hash(h + 7.7) - 0.5) * 0.8);
      g.dist = g.dist ?? (170 + 140 * hash(h + 5.1)) * C.travel; g.curve = g.curve ?? ((hash(h + 9.9) - 0.5) * 120);
      g.c0x = g.cx; g.c0y = g.cy; const len = Math.hypot(g.dx, g.dy) || 1; g.dx /= len; g.dy /= len; g.px = -g.dy; g.py = g.dx;
      for (const i of g.members) { const p = S.pts[i]; p.st = 2; p.g = g; p.ox = p.x - g.cx; p.oy = p.y - g.cy; }
      if (g.reshape) g.reshape(g);
      S.groups.push(g);
    }
  }
  function centroid(members) { let x = 0, y = 0; for (const i of members) { x += S.pts[i].x; y += S.pts[i].y; } const n = members.length || 1; return [x / n, y / n]; }
  function splitAngular(members, G, origin) {
    G = Math.max(1, Math.round(G));
    const c = origin || centroid(members); const cx = c[0], cy = c[1];
    const sorted = members.slice().sort((a, b) => Math.atan2(S.pts[a].y - cy, S.pts[a].x - cx) - Math.atan2(S.pts[b].y - cy, S.pts[b].x - cx));
    const n = Math.ceil(sorted.length / G), out = [];
    for (let gi = 0; gi < G; gi++) {
      const mem = sorted.slice(gi * n, (gi + 1) * n); if (!mem.length) continue;
      const gc = centroid(mem); let dx = gc[0] - cx, dy = gc[1] - cy; if (Math.hypot(dx, dy) < 2) { const a = (gi + 0.5) / G * TAU; dx = Math.cos(a); dy = Math.sin(a); }
      out.push({ gi, members: mem, cx: gc[0], cy: gc[1], dx, dy });
    }
    return out;
  }
  let repelGrid = null;
  function repel(idx, R, str, dt) {
    const g = repelGrid || (repelGrid = new Grid(R)); g.cell = R;
    g.build(S.pts, idx); const R2 = R * R;
    for (const i of idx) { const p = S.pts[i]; g.near(p.x, p.y, j => { if (j <= i) return; const q = S.pts[j]; const dx = q.x - p.x, dy = q.y - p.y; const d2 = dx * dx + dy * dy; if (d2 < R2 && d2 > 1e-4) { const d = Math.sqrt(d2); const f = (1 - d / R) * str * dt / d; p.vx -= dx * f; p.vy -= dy * f; q.vx += dx * f; q.vy += dy * f; } }); }
  }

  function letGo() {                                  // drop the gather without launching groups
    for (const i of S.rec) { const p = S.pts[i]; p.st = 0; p.g = null; } S.rec = []; S.gather = null; S.rbudget = 0;
  }
  function setFormation() {
    const fi = clamp(Math.round(C.formation), 0, FNAMES.length - 1);
    if (fi === S.fname) return;
    S.fname = fi; F = Fm[FNAMES[fi]]; letGo(); S.trail = null;
  }

  function step(dt, ptr) {
    S.t += dt; setFormation();
    if (S.grid.cell !== C.neighbor) S.grid.cell = C.neighbor;
    S.grid.build(S.pts, S.all);
    if (ptr.active) {
      if (S.lastPtr) { const a = Math.min(1, dt * 14); S.pv[0] = lerp(S.pv[0], (ptr.x - S.lastPtr[0]) / dt, a); S.pv[1] = lerp(S.pv[1], (ptr.y - S.lastPtr[1]) / dt, a); }
      S.lastPtr = [ptr.x, ptr.y];
    } else { S.lastPtr = null; S.pv[0] *= 0.9; S.pv[1] *= 0.9; }
    S.cool = Math.max(0, S.cool - dt);
    if (ptr.click) { ptr.click = false; if (S.gather) { release(ptr); S.gather = null; } S.cool = C.cooldown; }
    const want = ptr.active && S.cool <= 0;
    if (want) {
      if (!S.gather) { S.gather = { t: 0, dist: 0, lx: ptr.x, ly: ptr.y }; S.center[0] = ptr.x; S.center[1] = ptr.y; S.cvel[0] = S.cvel[1] = 0; S.rbudget = 0; if (F.start) F.start(ptr); }
      else { S.gather.t += dt; S.gather.dist += Math.hypot(ptr.x - S.gather.lx, ptr.y - S.gather.ly); S.gather.lx = ptr.x; S.gather.ly = ptr.y; }
      recruit(dt, ptr);
      if (F.gather) F.gather(dt, ptr);
    } else if (S.gather) { release(ptr); S.gather = null; }
    if (F.follow) F.follow(dt, ptr); else followLerp(dt, ptr);
    for (const g of S.groups) { g.t += dt; moveGroup(g, dt); }
    for (const p of S.pts) {
      if (p.st === 0) stepFree(p, dt, ptr); else if (p.st === 1) stepRec(p, dt, ptr); else stepLaunched(p, p.g, dt);
      const target = p.st > 0 ? 1 : p.hov;
      p.part += (target - p.part) * Math.min(1, dt * (target > p.part ? 7 : 2.2));
      p.hov = 0;
      if (p.st === 0 && p.part < 0.05) { p.fk = false; p.tsz = -1; }
    }
    if (F.after) F.after(dt, ptr);
    S.groups = S.groups.filter(g => {
      if (g.t >= g.dur) { for (const i of g.members) { const p = S.pts[i]; if (p.st === 2 && p.g === g) { p.st = 0; p.g = null; } } return false; }
      return true;
    });
  }

  // ==================== pointer: hover gathers, click or leave releases ====================
  // Hover position arrives through frame(dt, mouse); the click is caught here.
  const onDown = ev => { if (ev.pointerType !== 'touch') S.ptr.click = true; };
  canvas.addEventListener('pointerdown', onDown);

  // ==================== render: paper pass + instanced SDF dots ====================
  const PVS = `#version 300 es
  void main(){ vec2 p = vec2(gl_VertexID==1 ? 3.0 : -1.0, gl_VertexID==2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }`;
  const PFS = `#version 300 es
  precision highp float; uniform vec3 uPaper; uniform vec2 uRes; uniform float uGrain, uVig; out vec4 o;
  void main(){
    vec2 uv = gl_FragCoord.xy / uRes; float asp = uRes.x / uRes.y;
    float g = fract(sin(dot(floor(gl_FragCoord.xy * 0.5), vec2(12.9898, 78.233))) * 43758.5453);
    float vig = smoothstep(0.45, 1.15, distance(vec2(uv.x * asp, uv.y), vec2(0.5 * asp, 0.5)) * 1.1);
    vec3 c = uPaper + (g - 0.5) * uGrain - vig * uVig; o = vec4(c, 1.0);
  }`;
  const DVS = `#version 300 es
  layout(location=0) in vec2 corner; layout(location=1) in vec4 a; layout(location=2) in vec2 b;
  uniform vec2 uRes; uniform float uDpr; uniform vec3 uInk, uTaupe, uGreen, uDark;
  out vec2 vL; out float vR; out vec4 vCol;
  void main(){
    float r = a.z; float pad = r + 1.2; vec2 p = a.xy + corner * pad;
    gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
    vL = corner * pad * uDpr; vR = r * uDpr;
    float r0 = mod(a.w, 2.0); float fk = step(2.0, a.w);
    vec3 base = r0 < 0.5 ? uInk : uTaupe;
    vCol = vec4(mix(base, fk > 0.5 ? uDark : uGreen, b.y), b.x);
  }`;
  const DFS = `#version 300 es
  precision highp float; in vec2 vL; in float vR; in vec4 vCol; out vec4 o;
  void main(){ float d = length(vL) - vR; float al = smoothstep(0.8, -0.8, d) * vCol.a; o = vec4(vCol.rgb, al); }`;
  function makeProg(vs, fs) {
    const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p;
  }
  const progPaper = makeProg(PVS, PFS), progDots = makeProg(DVS, DFS);
  const U = (p, n) => gl.getUniformLocation(p, n);
  const MAX = 4000; const data = new Float32Array(MAX * 6);
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const cb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 0); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 24, 16); gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);

  function fill() {
    let n = 0; const W = S.W, H = S.H; const N = Math.min(S.pts.length, MAX); const op = C.opacity, ds = C.dotSize, sv = C.sizeVar;
    for (let i = 0; i < N; i++) {
      const p = S.pts[i];
      const e = Math.min(p.x, W - p.x, p.y, H - p.y); const fade = clamp(e / 26, 0, 1);
      const base = Math.max(p.sz + p.sv * sv, 0.3) * ds; const tgt = p.tsz > 0 ? p.tsz * ds : base * (1 + (p.fk ? 0.45 : 0.18));
      const al = lerp(p.al, 0.95, p.part) * fade * fade * op; const sz = lerp(base, tgt, p.part);
      data[n++] = p.x; data[n++] = p.y; data[n++] = sz; data[n++] = p.role0 + (p.fk ? 2 : 0); data[n++] = al; data[n++] = p.part;
    }
    return N;
  }
  function draw() {
    gl.viewport(0, 0, canvas.width, canvas.height); gl.disable(gl.BLEND);
    gl.bindVertexArray(null); gl.useProgram(progPaper);
    gl.uniform3f(U(progPaper, 'uPaper'), ...hex(C.paper)); gl.uniform2f(U(progPaper, 'uRes'), canvas.width, canvas.height);
    gl.uniform1f(U(progPaper, 'uGrain'), C.grain); gl.uniform1f(U(progPaper, 'uVig'), C.vignette);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const n = fill();
    gl.useProgram(progDots);
    gl.uniform2f(U(progDots, 'uRes'), S.W, S.H); gl.uniform1f(U(progDots, 'uDpr'), canvas.width / Math.max(S.W, 1));
    gl.uniform3f(U(progDots, 'uInk'), ...hex(C.ink)); gl.uniform3f(U(progDots, 'uTaupe'), ...hex(C.taupe));
    gl.uniform3f(U(progDots, 'uGreen'), ...hex(C.green)); gl.uniform3f(U(progDots, 'uDark'), ...hex(C.feature));
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, n * 6));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); gl.bindVertexArray(null);
  }

  // ==================== effect ====================
  let built = false;
  function syncSize() {
    const W = Math.max(1, canvas.clientWidth), H = Math.max(1, canvas.clientHeight);
    if (!built) { S.W = W; S.H = H; buildCrowd(); built = true; }
    else if (W !== S.W || H !== S.H) resizeCrowd(W, H);
  }
  return {
    rebuild() { built = false; },
    dispose() { canvas.removeEventListener('pointerdown', onDown); if (geo) { geo.svg.remove(); geo = null; } },
    frame(dt, mouse) {
      syncSize();
      const ptr = S.ptr;
      const present = mouse[0] < 50 && mouse[1] < 50;
      ptr.active = present;                     // touch: move gathers, the lift's pointerleave releases
      if (present) { ptr.x = (mouse[0] * 0.5 + 0.5) * S.W; ptr.y = (0.5 - mouse[1] * 0.5) * S.H; }
      if (dt > 0) step(Math.min(dt, 1 / 30), ptr); else ptr.click = false;
      draw();
    },
  };
}
