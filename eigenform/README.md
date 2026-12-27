# eigenform

A library of forms, and a small engine for them in JavaScript, HTML and Go.

A **form** is data: a state and a turn. The turn goes back into itself until it changes nothing (it settles), comes round to where it was (a cycle), or has used the room it was given. A switch, a spring, a knot, a slime mold and an agent's field of rights are all written that way, so one set of primitives covers all of them:

| Primitive | Here |
| --- | --- |
| Distinction | `mark`, and names that hold only inside their body |
| Indication | what a mark, a name or a place in a field points at |
| Recursion | a state that contains itself (`koch`, `eigenfield`) |
| Loop | a run that settles (`fixed-point`, `spring`) |
| Cycle | a run that comes round (`heartbeat`, `torus-knot`, `life`) |

[SPEC.md](SPEC.md) describes the format. `forms/` holds the library.

## Use

```js
import { read, run, start } from "./js/eigenform.js";
const form = read(await (await fetch("forms/torus-knot.form.json")).text());
const r = run(form, { params: { p: 2, q: 5 } });   // r.end, r.turns, r.out, r.head, r.svg()
const m = start(form); m.step(); m.svg();          // or take the turns yourself
```

```html
<script type="module" src="js/element.js"></script>
<eigen-form src="forms/spring.form.json" stiffness="300"></eigen-form>
```

```go
f, err := eigenform.Library("torus-knot")
r, err := f.Run(eigenform.Options{Params: map[string]any{"p": 2, "q": 5}})  // r.End, r.Head, r.SVG
```

```
go run ./cmd/eigenform run latch in@0:wake=true
go run ./cmd/eigenform svg koch depth=3 > koch.svg
```

Many forms travel as one `.mon` pack: `js/pack.js` writes and reads them, and `ReadPack` reads them in Go.

## One result everywhere

`vectors.json` holds the shared cases: expressions, and whole runs with the head of their ledger. Both engines must give the same values, errors, turns, work, heads and SVG bytes. A new language is done when it passes them.

```
npm run test:eigenform                      # from the repository's root
cd eigenform && go test ./...
node eigenform/test/vectors.mjs --write     # after a change that is meant to change results
```

## How it connects

- **The rest of this repository**: `params` are its `defineParams` definitions, and `torus-knot` has its radii and phases. Its GPU sims do not run here.
- **CogOS**: a run's ledger has the shape of its CogBlocks.
- **MonEngine**: the pack container is `.mon`. MonEngine's own validator knows neither the kind `Form` nor the folder `forms/` yet, so it refuses such a pack until both are added there.
- **A2UI**: a form computes and draws. Buttons and text fields stay with a UI protocol; `in` and `out` are where the two meet.

## Where it strains

- **The language must stay small.** Each word has to be written, bit for bit, in every language. Add one only when a form cannot be written without it.
- **Speed.** Expressions are interpreted. The slime mold with 1,400 agents takes about 10 ms a turn; the GPU version in `src/gl` handles far more. A heavy form needs a native twin that is checked against the plain one.
- **Same is not close.** Matching to the last bit rules out the platform's `sin`, and GPU arithmetic altogether. A GPU twin can only be held to a tolerance.
- **Not an effect system.** A form cannot fetch, wait for a person or press anything. A host tells it things and reads what it offers.
