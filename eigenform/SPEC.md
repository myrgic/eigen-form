# The form format, `eigenform/v1`

A form is one JSON object. It holds no code, only expressions in the small language below. An implementation that gives the results in `vectors.json` is a correct one.

```json
{
  "apiVersion": "eigenform/v1", "kind": "Form",
  "id": "heartbeat", "title": "Heartbeat",
  "state": { "beat": false },
  "turn": { "beat": ["mark", "beat"] },
  "room": 100
}
```

| Key | What it is |
| --- | --- |
| `id`, `title`, `idea`, `family` | What it is called and what it shows. `id` and `title` are required |
| `params` | What is chosen before it runs. The definitions are those of eigen-form's `defineParams`: `type` (`number`, `angle`, `boolean`, `select`), `min`, `max`, `default`, and optionally `step`, `scale`, `unit`, `label`, `group`, `options`, `prereg` |
| `in` | What it can be told while it runs: `number`, `boolean`, or `pulse` (true for one turn). Each may have `min`, `max`, `default`, and `step`, `scale`, `unit`, `label`, `group` for whoever draws a control |
| `state` | Its parts at turn 0, each an expression over the params |
| `with` | Working names, as `[name, expression]` pairs. Each is worked out once a turn at most, and only when used |
| `turn` | The next value of each part. All of them look at the state before the turn. A part left out stays as it is |
| `same` | What has to come back for two states to count as the same. Without it, the whole state |
| `room` | The most turns a run may take, 1 to 100,000. Required |
| `rate` | Turns a second when it is shown live. 30 without it |
| `out` | What it offers to others: `{ "type", "value" }` |
| `view` | How it looks: a `box` and a list of `marks` |

Names are up to 32 letters and digits, starting with a small letter. Params, ins, state and working names share one space, and none may be used twice. A name bound inside an expression may not be one that the expression can see already. Keys that are not listed are refused, at every level, and so is `null`. The canonical text of a form takes 1 MiB at most.

## Turns

1. The form hears what it was told since the last turn. If any in changed, the search for an ending starts again from here.
2. The turn is worked out.
3. `same` is worked out for the new state. If it equals the one before, the form has **settled** and keeps the state it had. If it equals an earlier one, the form is in a **cycle**, and the period is the number of turns between them. If the turns reach `room`, the run ends there. A host that keeps a form alive, as `<eigen-form>` does, gives it that room again each time it hears something new.

An ending is about what `same` names. With the whole state it is exact: the rule can only repeat. With a rounded value it is a judgement by the form's author. A rounded value that swings around its goal can come back before it has arrived, so compare how far a turn moves it instead, as `fixed-point` does.

## Expressions

A number, `true` or `false` is itself. A text is a name. Anything else is a list that starts with a word. Values are numbers (64-bit), true and false, texts, lists, and fields. There is no conversion between them, and a wrong type is an error. Arguments are worked out from left to right.

| Words | |
| --- | --- |
| `mark` | Laws of Form: marked (true) when nothing inside is marked. `["mark"]` is marked. All of logic is written in it: `not a` is `mark a`; `or a b` is `mark (mark a b)`; `and a b` is `mark (mark a) (mark b)` |
| `+ - * / mod min max abs floor round sqrt sin cos exp` | `mod x y` is `x - y * floor(x / y)`. `round x n` is `floor(x * 10^n + 0.5) / 10^n`. A result that is not a finite number is an error |
| `< <= > >= =` | `=` compares numbers, booleans and texts of the same type |
| `if c a b`, `let name v body` | |
| `list`, `len l`, `at l i`, `set l i v`, `range n`, `flat l` | Lists count from 0. Outside a list is an error |
| `map name l body`, `fold acc name l first body` | The only repetition inside a turn, so every turn ends |
| `str "text"`, `join a b ...` | |
| `chance n ...` | A number from 0 up to 1 that depends only on the whole numbers given. Give it a seed, a turn count and an index |
| `grid x y w h body` | A field: `w` by `h` 32-bit numbers, up to 1024 a side |
| `get f x y`, `size f`, `total f` | `get` rounds down, and is 0 beyond the edge |
| `relax f keep` | One tick of a layer by itself: the sum of the 3 by 3 around each place, over 9, times `keep` |
| `deposit f places amount most` | Adds `amount` at each `[x, y]`, one after another, never above `most` |

`map`, `fold`, `let` and `grid` give names to values; the name is seen only in the body.

**Work.** Every expression costs 1 each time it is worked out. `range`, `set`, `flat`, `relax`, `deposit` and `total` also pay for the items they touch, `join` and `=` for the characters of a text (in UTF-16 units), and a drawing 10 for each mark and 1 for each point, character and place in a field. A turn, a `same`, an `out` or a drawing may cost 5,000,000, and more is an error.

**Weight.** Lists can share their parts, so a value that is cheap to make can be endless to write out. Before a value is hashed or offered, it is weighed, every part as often as it is seen: a number 8, a text 1 and its characters, a field 100 and its places, anything else 1. It may weigh 5,000,000 and nest 256 deep. A drawing may write 5,000,000 characters.

**Depth.** An expression may nest 256 deep, counted on through the working names it uses.

**What a host owes a stranger's form.** These limits make every turn and every drawing end. They do not make them quick or light: a form made to be slow can take a few seconds and a few hundred megabytes for one turn, and can do that for every turn of its room. From one turn to the next it holds its state, and what the run keeps: a block of its ledger and a hash for each turn. A host that runs such a form should take the turns itself (`start` and `step`), stop when it has seen enough, and keep it off a thread that people are waiting for, for example in a worker. `<eigen-form>` runs on the page's own thread, so give it forms you trust.

**Errors** have a code: `shape`, `name`, `arity`, `type`, `number`, `range`, `work`. A form with more than one fault is refused everywhere, but which fault is told first can differ. An object must not have the same key twice; readers may differ on one that does.

## Numbers

Implementations agree to the last bit. Add, multiply, divide and square root are exact in IEEE 754. The rest is spelled out:

- `sin`, `cos` and `exp` are never those of the platform. The method and constants are in `js/eigenform.js` and `number.go`. `sin` and `cos` take -1,000,000 to 1,000,000; `exp` takes up to 700, and is 0 below -700.
- A product and a sum round separately. Compilers that fuse them (Go on arm64 does) must be stopped.
- `chance` mixes 32-bit whole numbers; see the same files.

## Drawing

`box` is `[x, y, width, height]`. Each mark is one of `path` (`points`, `close`), `circle` (`at`, `r`), `box` (`at`, `size`, `corner`), `text` (`at`, `text`, `size`, `anchor`) or `field` (`field`, `low`, `high`), which fills the box in 12 steps. Any mark may have `fill` and `when`, any but `field` also `stroke`, `width` and `tone` (opacity), and all may have `each: [name, list]` to be repeated. Apart from `fill`, `stroke`, `close` and `anchor`, all of these are expressions.

Colours are names from the stage theme (`ink`, `on-floor`, `item`, `accent`, `ok`, `s1` to `s6` and the rest), never values. They become `var(--su-…)`, so a form takes the look of the page around it. Numbers in the SVG are rounded to 2 places, and a character that XML cannot hold becomes U+FFFD.

## The ledger

A run is also a chain of blocks in the shape of a CogBlock, `{ v, seq, ts, from, type, payload, prev, hash }`, where `ts` is the turn and never the clock. The genesis is the hash of the form's own hash and its params. The blocks are `start`, `act` (what it was told), `tick` (the hash of the state after a turn) and `end`. The last hash is the run's **head**: the same form, params and ins give the same head in every language.

Hashes are SHA-256 of canonical JSON (sorted keys, no spaces, numbers as JavaScript writes them; RFC 8785). A text with half a surrogate pair is refused. In a hash, a field stands as `{"field": [w, h, "<sha256 of its 32-bit floats, little-endian>"]}`. There is no -0: it is hashed as 0, in a field too.

## Packs

Many forms travel as `forms/<id>.form.json` in a `.mon` file (`pack.monengine/v1`, type `library`). A reader takes 512 files at most, 4 MiB in one and 16 MiB in all, and refuses a pack whose files and manifest do not match one to one. What is wrong with a damaged zip may be seen by one reader and not by another, but no reader takes a form that differs from its hash.
