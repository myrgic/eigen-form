# eigen-form

**Drawings that are really equations, running live in the browser.**

A knot traced by a moving point. Slime mold finding its way. Smoke rings, flocks, sand on
a vibrating plate. Each picture here is a mathematical system that runs while you watch,
and its knobs are the numbers in its equations.

<p>
  <img src="gallery/posters/welded_asteroids.webp" width="32%" alt="Welded Asteroids: trails on a surface glued at its edges">
  <img src="gallery/posters/smoke_rings.webp" width="32%" alt="Smoke Rings: contour lines of particles in orbit">
  <img src="gallery/posters/physarum.webp" width="32%" alt="Slime-mold trails forming a network">
</p>

### [Open the lab](https://myrgic.com/eigen-form/hub/) · [Simulations and their sources](https://myrgic.com/eigen-form/)

## What's in it

- **The lab** (`apps/`, `hub/`): 14 simulations, each a web page of its own. Three are
  played by music: *The Mark, Live*, *Physarum, Live* and *VJ Deck*.
- **The library** (`src/`): draws a torus knot, the Myrgic mark, on a canvas, with no
  dependencies and no build step.
- **[eigenform](eigenform/README.md)** (`eigenform/`): a library of forms, such as loops,
  cycles, curves and fields, written as data. Engines in JavaScript and Go, and an HTML
  element, give the same result from the same form.
- **The gallery** (`gallery/`): the articles and papers behind the simulations.

## Put the mark on a page

Copy `src/` next to your page, then:

```html
<canvas data-myrgic-mark width="1080" height="1080"></canvas>
<script type="module" src="src/eigen-form.js"></script>
```

It starts by itself. `data-p` and `data-q` choose another knot, and
[the API reference](docs/api.md) lists the other settings. From a script:

```html
<canvas id="mark" width="1080" height="1080"></canvas>
<script type="module">
  import { createTrefoilMark } from "./src/eigen-form.js";
  const mark = createTrefoilMark(document.getElementById("mark"), { period: 6000 });
  mark.setParam("precession", 20000);
</script>
```

Browsers don't load modules from `file://`, so serve the folder while you work, for
example with `python3 -m http.server`.

## Work on it

```sh
git clone https://github.com/myrgic/eigen-form.git
cd eigen-form
python3 -m http.server      # then open http://localhost:8000/hub/
npm run check               # tests, drawing checks and the lab's registry
```

`npm run check` needs Node 20 or newer, and Go for the engine's second half. The drawing
checks run the engine without a screen and compare every drawing call with a recorded
one, so a change in what it paints can't slip through.

To add a simulation, make a folder in `apps/` with an `app.json`, then run
`npm run lab:build`. Never edit `hub/registry.json` by hand: it is made from those files.
[The lab's design](docs/lab-design.md) explains the rest. Merging to `main` publishes.

## Read further

| | |
|---|---|
| [API](docs/api.md) · [Parameters](docs/parameters.md) | Every setting, with ranges |
| [Construction](docs/construction.md) | The mathematics of the knot and its trail |
| [Architecture](docs/architecture.md) | The parts of the engine |
| [Declared parameters](docs/params-panel-design.md) · [Design kit](docs/design-kit.md) | Control panels and the visual language |
| [Roadmap](ROADMAP.md) | Where it's going |

## License

[MIT](LICENSE). Copyright 2026 Myrgic Labs.
