# How the engine is put together

The parts of the drawing engine in `src/`, and the tests that catch a change in what it draws. For what eigen-form is, see the [README](../README.md).

## Seams (v0.1)

The engine is split along its natural joints, a re-architecture with no
new rendering capability, proven by every example still rendering
identically (see Goldens, below):

- `src/dynamics/torus-knot.js`: the (p, q) torus-knot parametrization,
  phase windows, smoothstep, and arc-length-bounded stepping. Pure
  functions of parameters and time; no canvas, no DOM.
- `src/dynamics/substrate.js`: the trail's deposit-and-decay fade
  accumulator, as pure state.
- `src/palette/gradients.js`: the canonical `spectrum` gradient band,
  hue/lightness sampling along the closure cycle, and color-string
  parsing. The band itself is a fully configurable panel parameter
  (`hueStart`/`hueEnd`/`sat`/`light`/`lightEnd`), not a menu of named
  presets — see [api.md](api.md), "Gradients".
- `src/backends/canvas2d.js`: every `ctx` call the engine makes, named.
  Agnostic to whether `ctx` is a real `CanvasRenderingContext2D` or the
  capture stand-in below; the same calls either paint pixels or get
  recorded for hashing.
- `src/backends/capture.js`: a stand-in for `CanvasRenderingContext2D`
  that records every call and property set into an ordered op list
  instead of painting, so the engine can run headlessly under Node and
  be hashed for regression. Node-only (uses `node:crypto`); never
  imported by the browser-facing assembly.
- `src/lifecycle/mount.js`: the only file that touches `document`,
  `window`, `requestAnimationFrame`, or `IntersectionObserver`:
  data-attribute auto-init, the animation loop, off-screen pausing, and
  the reduced-motion check.
- `src/figure-spec.js`: a mark's full parameter state as a small
  versioned document (`exportSpec()` / `fromSpec()`), new in v0.1; v0.2
  adds `withParamsStore()` / `paramsStoreOf()`, additive, so a spec can
  also carry a `defineParams()` store's schema hash and values.
- `src/eigen-form.js`: the thin assembly, composing the above into the
  same `createTrefoilMark` public API v0.0.2 shipped. The split changed
  nothing observable.
- `src/params/define.js` (v0.2): `defineParams(schema)` — a simulation
  declares its knobs as a typed schema (number/angle/boolean/select,
  with `min`/`max`/`step`/`scale`/`prereg`), gets back a validated store
  (`get`/`set`/`values`/`subscribe`/`serialize`/`hydrate`/`locked`) plus
  the linear/log/log-complement slider-fraction mapping every renderer
  shares. No DOM.
- `src/panel/render.js` (v0.2): `renderPanel(store, container, opts)` —
  the generated control surface. Renders a store's declared groups as
  knobs by type, `opts.gauges` as read-only rows, and any `prereg`-
  locked param as a display-only value with a lock glyph, never a
  writable control. Themed entirely through `src/panel/tokens.css` +
  `src/panel/panel.css` (scoped under `.ef-panel`), the canonical token
  file the hub shell links too. See [params-panel-design.md](params-panel-design.md).

## Goldens

`tools/golden.js` drives `createTrefoilMark()` headlessly under Node,
with a fixed virtual clock (no real timers, no reduced-motion query) and
the capture backend standing in for the canvas, across six scenarios
(default settle, the first 3000ms of the emergence sequence, a custom
gradient, precession, parallax, and a non-default (p, q)). Each
scenario's op stream is hashed with sha256; the hashes are committed to
`goldens/ops-v0.0.2.json`.

```sh
node tools/golden.js          # regenerate the golden file
node tools/golden.js --check  # compare against it; exits 1 on any drift
```

Any change to what the engine paints, intentional or not, moves a hash.
That's the point: a rendering change becomes a loud, reviewed event
instead of a silent visual drift.

## No bundler

As of v0.1, `src/eigen-form.js` is a thin ES-module assembly over the
seams above: it `import`s from them directly, resolved natively by the
browser, with no bundler. That means the script tag needs
`type="module"`, and it means opening an HTML page straight from disk
(`file://...`) generally will not load the mark, since browsers block
ES module fetches across the `file:` origin. Serve the page over
`http://` during local development instead (any static file server
works, for example `python3 -m http.server` from the repo root), and
everything works the same as before. Production is unaffected: GitHub
Pages (and any other static host) serves over `https://`, where this
restriction doesn't apply. This is the honest tradeoff of keeping the
library dependency-free and build-step-free while still splitting it
into real files: native browser module resolution instead of a
bundler, at the cost of `file://` convenience during local development.
