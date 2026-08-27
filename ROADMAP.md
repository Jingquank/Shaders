# Roadmap — Shader Studio

The studio's strategic pivot: from a single-file portfolio artifact to a
**hosted product** (`studio/`, React + Vite + TypeScript), with the original
single-file studio (`figma-shader-orb/index.html`) kept as the reference
implementation. Design source of truth: `figma-shader-orb/DESIGN.md`
("The Oscilloscope") + `.impeccable.md`.

## Done (2026-07)

- **Phase 0 — docs + tokens + scaffold.** DESIGN.md (Stitch format, token
  frontmatter, six named rules) + `.impeccable/design.json` sidecar; token
  system applied to the legacy studio (CSS custom properties, No-Shadow Rule,
  ladder consolidation); `studio/` scaffold with Vercel CSP config
  (`script-src 'unsafe-eval'` for the engine model).
- **Phase 1 — architecture proof.** Engines as verbatim `?raw` source strings
  compiled with `new Function` (live-edit + export preserved); `<ShaderCanvas>`
  imperative island (keyed remount = fresh GL context, rAF outside React,
  config read by reference — zero per-frame re-renders); asset-DOM bridge for
  the engines' `getElementById('asset-*')` contract.
- **Phase 2 — all six shaders.** orb, lava, pixels, particle, tide, bleed on
  the typed registry (lineup since cut to silk, aurora, web, globe — see
  2026-08 below) (`ControlDescriptor` union normalized from the tuple
  schema); generated panel: layers, sub-groups, deps gating with
  auto-collapse, swatch strips, seg presets, rot/crop/file rows, editable
  readouts.
- **Phase 3 — feature parity.** Standalone HTML export (byte-compatible
  template), preset JSON, PNG (in-loop capture), MP4 (MediaRecorder,
  mp4→webm fallback); CodeMirror 6 editor with hot-swap + two-layer
  auto-revert (compile + runtime freeze); deep links (`?shader/?set/?text`)
  and deterministic capture mode (`?t/mx/my`); persistence on the same
  `shader-studio-v1` key with the legacy key-migration preserved
  (`avoidStrength→cursorPull` sign-flip verified) + IndexedDB media; hero
  overlay; whole-app snapshot undo/redo.
- **Phase 4 — the instrument.** ⌘K command palette (cmdk), monochrome toasts
  (Sonner), NumberFlow FPS readout, restrained motion (150ms fades, palette
  enter), keyboard operability, reduced-motion boot-paused.

## Done (2026-08)

- **Lineup cut.** Retired orb, lava, pixels, particle, tide, iris and crest
  from the product; renamed bleed → **aurora** (saved bleed configs, code
  edits and media migrate on load). The legacy single-file studio keeps the
  full original lineup.
- **Globe.** New wireframe-globe engine (instanced 2d line segments, cursor
  bulge, drag-to-spin, numbered callouts that latch onto grid nodes) with a
  `text` control type for the callout numbers/labels.
- **Crowd.** New audience engine: a murmuration of ink and taupe points
  (CPU boids over a spatial hash, one instanced SDF-dot draw) that hovering
  gathers into a formation — the pal mascot stippled straight from its SVG
  paths, or a ring / trail / star / blob / hex / swarm — and a click or a
  leave releases as small travelling copies. Prototyped as an artifact first
  (six formations, then the mascot round, then five ways of drawing the pal
  so it reads — outline, beads, solid, emphasis, blue noise — now the
  `pal style` control; the pal fills in at a fixed size, edges and face first).
- **Scale.** New engine for the "scale content production" brief: the pal on a
  card, multiplied five ways under one `mode` control — warhol (split, recolour,
  dive into the card under the cursor), formats (a master fans into story /
  portrait / square / wide with colourway variants stacked behind), wall (a
  screen wall that switches on, pulls back and keeps re-tuning), mosaic (pals
  tile into a pal; each finished level is rendered once and becomes the tile of
  the next — an endless pull-back), feed (scroll columns that multiply; a pointer
  slows its column). One instanced draw: cards and pals are SDFs, the face is a
  mask texture rasterised from the SVG paths, blink is a shader squash. Prototyped
  as a nine-loop artifact first (the doubling idea plus eight readings of
  "scale"); the five that survived became the modes.
- **Pal.** The mascot as a signed-distance field — the body is an exact
  rounded-box SDF, the eyes and smile are the real SVG paths sampled as a
  mask in body-local space — with three directions on a `direction` seg:
  goo (smooth-union with a pointer blob and a lagging droplet), sticker
  (die-cut border, shadow, 2.5D tilt, sheen) and echo (spring chase with
  onion-skin ghosts through the campaign palette). A `lineup` seg shows the
  pal live in four surfaces at once — tile / story / feed / hero, framed
  bare, as their real placements (app icon, story, product card, site hero
  carrying the studio's hero text), as export specs with crop marks, or as
  ink hardware — one engine instance per frame sharing the config
  (`Lineup.tsx`); a `surface` seg shapes the single canvas and the export
  (free / 1:1 / 9:16 / 4:5 / 16:9) via the registry's new config-aware
  `frame`. A composition rule inside the engine places the pal from the
  canvas aspect alone. World
  palettes recolour the ground and ghosts while the pal's own colours stay
  fixed. Prototyped as an artifact first (five directions across four device
  frames, then cut to three and reframed as bare / placement / spec /
  hardware surfaces).

## Next

- **Deploy.** `cd studio && vercel` — vercel.json carries the CSP
  (unsafe-eval for engines, blob:/data: for media). Confirm engine eval,
  video upload, and MP4 capture on the hosted origin (Risk R1/R3 from the
  migration plan).
- **Share links.** Serialize the active config into a shareable URL
  (`?set=` already covers overrides; add full-preset encoding).
- **Sandboxed engine host.** When share links can carry third-party engine
  code, move eval into a sandboxed iframe (postMessage bridge) so the parent
  origin can drop `unsafe-eval` — planned upgrade, not needed for v1.
- **Accounts / saved projects.** Cloud persistence beyond the browser.
- **Bundle diet.** Manual chunks for engine sources (the ~130KB default
  pixels image left with the pixels shader).
- **Retire or redirect the legacy studio** once the product is deployed and
  linked from the repo README.
