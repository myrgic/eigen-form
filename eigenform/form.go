// Package eigenform reads a form, runs it and draws it. A form is data, described in SPEC.md; js/eigenform.js is the
// same thing for JavaScript, and both give the same bytes.
//
//	f, err := eigenform.Library("torus-knot")
//	r, err := f.Run(eigenform.Options{Params: map[string]any{"p": 2, "q": 5}})
//	fmt.Println(r.End, r.Turns, r.Head)
//	os.WriteFile("knot.svg", []byte(r.SVG), 0o644)
package eigenform

import (
	"embed"
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

//go:embed forms/*.form.json
var library embed.FS

// IDs names the forms of the library.
func IDs() []string {
	l, _ := fs.Glob(library, "forms/*.form.json")
	for i, n := range l {
		l[i] = strings.TrimSuffix(strings.TrimPrefix(n, "forms/"), ".form.json")
	}
	return l
}

// Library reads one of the forms that come with this package.
func Library(id string) (*Form, error) {
	b, err := library.ReadFile("forms/" + id + ".form.json")
	if err != nil {
		return nil, &Error{"name", "the library has no form " + id}
	}
	return Read(b)
}

// Def says what a param or an in may be. The fields are those of eigen-form's defineParams.
type Def struct {
	Type          string
	Min, Max      *float64
	Options       []any
	Default, Lock any
}

type named struct {
	name string
	f    code
}
type drawn struct {
	src  map[string]any
	list code
	slot int
	f    map[string]code
}

// Form is a form that has been checked and is ready to run.
type Form struct {
	ID, Title, Idea, Family string
	Params, In              map[string]Def
	Room                    int
	Rate                    float64
	Digest                  string
	Source                  map[string]any

	init, turn, out []named
	same            code
	box             []float64
	marks           []drawn
	slots, withs    int
}

var keys = strings.Fields("apiVersion kind id title idea family params in state with turn same room rate out view")
var must = map[string][]string{"path": {"points"}, "circle": {"at", "r"}, "box": {"at", "size"}, "text": {"at", "text"}, "field": {"field", "high"}}
var may = map[string][]string{"path": {"close"}, "box": {"corner"}, "text": {"size", "anchor"}, "field": {"low"}}
var notOnField = strings.Fields("stroke width tone")
var common = strings.Fields("mark each when fill stroke width tone")
var worked = strings.Fields("when points at r size corner text field low high width tone")
var isID = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// Colours are named, never given: a theme says what they are. The value is what shows where no theme is set.
var Colours = map[string]string{"ink": "#131826", "mute": "#566078", "line": "#cbd2e1", "card": "#ffffff", "floor": "#e7ebf4", "on-floor": "#5b6785", "mute-floor": "#8791a8", "accent": "#0a6fab", "accent-bg": "#d9ecf8", "on-accent": "#ffffff", "item": "#6d4fd6", "mark": "#d1512e", "ok": "#176b47", "warn": "#855300", "bad": "#b52832", "s1": "#1870a1", "s2": "#d1512e", "s3": "#651c88", "s4": "#772c18", "s5": "#297d2d", "s6": "#a860af"}

func has(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}
func object(src map[string]any, k string) map[string]any {
	v, ok := src[k]
	if !ok {
		return nil
	}

	m, ok := v.(map[string]any)
	if !ok {
		fail("shape", "%s holds names", k)
	}
	return m
}

var defs = map[string]string{"min": "number", "max": "number", "step": "number", "scale": "string", "unit": "string", "label": "string", "group": "string", "options": "list", "type": "string", "default": "", "prereg": ""}

func define(v any, what string, types ...string) Def {
	o, ok := v.(map[string]any)
	if !ok {
		fail("shape", "%s needs a type", what)
	}
	d := Def{Default: o["default"], Lock: o["prereg"]}
	d.Type, _ = o["type"].(string)
	d.Options, _ = o["options"].([]any)
	if !has(types, d.Type) {
		fail("shape", "%s is one of %s", what, strings.Join(types, ", "))
	}
	for k, v := range o {
		if want, ok := defs[k]; !ok || want != "" && typeOf(v) != want {
			fail("shape", "%s cannot have that %s", what, k)
		}
	}
	if strings.HasPrefix(what, "in ") && (o["options"] != nil || o["prereg"] != nil) {
		fail("shape", "%s has no options and is never fixed", what)
	}
	if s, ok := o["scale"]; ok && s != "linear" && s != "log" && s != "log-complement" {
		fail("shape", "%s has no such scale", what)
	}
	if n, ok := o["min"].(float64); ok {
		d.Min = &n
	}
	if n, ok := o["max"].(float64); ok {
		d.Max = &n
	}
	if d.Type == "select" {
		if len(d.Options) == 0 {
			fail("shape", "%s needs options", what)
		}
		for _, x := range d.Options {
			if _, ok := x.(string); !ok {
				fail("shape", "%s needs options", what)
			}
		}
	}
	return d
}

func (d Def) check(v any, what string) any {
	switch i := v.(type) { // Go callers may write 2 for 2.0
	case int:
		v = float64(i)
	}
	switch d.Type {
	case "number", "angle":
		n, ok := v.(float64)
		if !ok || n-n != 0 {
			fail("type", "%s is a number", what)
		}
		if d.Min != nil && n < *d.Min || d.Max != nil && n > *d.Max {
			fail("range", "%s is out of its range", what)
		}
		if n == 0 {
			return 0.0 // and not -0
		}
	case "boolean", "pulse":
		if _, ok := v.(bool); !ok {
			fail("type", "%s is true or false", what)
		}
	default:
		for _, o := range d.Options {
			if o == v {
				return v
			}
		}
		fail("range", "%s is not one of its options", what)
	}
	return v
}

func (d Def) start() any {
	if d.Lock != nil {
		return d.Lock
	}
	return d.Default
}

func (d Def) rest() any {
	if d.Default != nil {
		return d.Default
	}
	if d.Type == "number" {
		return 0.0
	}
	return false
}

// halfCharacter finds a \ud83d without its other half. encoding/json would quietly put another character there.
func halfCharacter(text []byte) bool {
	unit := func(i int) uint64 {
		if i+6 > len(text) || text[i] != '\\' || text[i+1] != 'u' {
			return 0
		}
		n, _ := strconv.ParseUint(string(text[i+2:i+6]), 16, 16)
		return n
	}
	for i := 0; i < len(text); i++ {
		if text[i] != '\\' {
			continue
		}
		switch u := unit(i); {
		case u >= 0xdc00 && u < 0xe000:
			return true
		case u >= 0xd800 && u < 0xdc00:
			if v := unit(i + 6); v < 0xdc00 || v >= 0xe000 {
				return true
			}
			i += 11
		default:
			i++
		}
	}
	return false
}

// Read checks a form and makes it ready to run.
func Read(text []byte) (f *Form, err error) {
	defer catch(&err)
	if !utf8.Valid(text) || halfCharacter(text) {
		fail("shape", "a text holds half a character")
	}
	var src map[string]any
	if e := json.Unmarshal(text, &src); e != nil {
		var kind *json.UnmarshalTypeError
		if errors.As(e, &kind) && strings.HasPrefix(kind.Value, "number ") {
			return nil, &Error{"number", e.Error()}
		}
		if strings.Contains(e.Error(), "max depth") {
			return nil, &Error{"range", e.Error()}
		}
		return nil, &Error{"shape", "this is not a JSON object: " + e.Error()}
	}
	if src["apiVersion"] != "eigenform/v1" || src["kind"] != "Form" {
		fail("shape", `a form says "apiVersion": "eigenform/v1", "kind": "Form"`)
	}
	whole := written(src)
	if len(whole) > Long {
		fail("range", "a form takes at most %d bytes", Long)
	}
	for k := range src {
		if !has(keys, k) {
			fail("shape", "a form has no %q", k)
		}
	}
	f = &Form{Source: src, Params: map[string]Def{}, In: map[string]Def{}, Rate: 30}
	f.ID, _ = src["id"].(string)
	f.Title, _ = src["title"].(string)
	f.Idea, _ = src["idea"].(string)
	f.Family, _ = src["family"].(string)
	for _, k := range []string{"idea", "family"} {
		if v, ok := src[k]; ok && typeOf(v) != "string" {
			fail("shape", "%s is a text", k)
		}
	}
	state, okS := src["state"].(map[string]any)
	turn, okT := src["turn"].(map[string]any)
	room, _ := src["room"].(float64)
	if !isID.MatchString(f.ID) || f.Title == "" || !okS || !okT || room < 1 || room != math.Floor(room) {
		fail("shape", "a form needs an id like slime-mold, a title, a state, a turn and room")
	}
	if room > Room {
		fail("range", "a form may take at most %d turns", Room)
	}
	f.Room = int(room)
	if r, ok := src["rate"]; ok {
		if f.Rate, ok = r.(float64); !ok || f.Rate <= 0 {
			fail("shape", "rate is turns a second")
		}
	}
	names, known := &scope{names: map[string]code{}}, map[string]int{}
	build := func(e any, s *scope) code { depth(e, known, 0); return compile(e, s, &f.slots) }
	add := func(n string, get code) {
		if !isName.MatchString(n) {
			fail("shape", "%q is not a name", n)
		}
		if names.find(n) != nil {
			fail("name", "two things are called %q", n)
		}
		names.names[n] = get
	}
	params, in, out := object(src, "params"), object(src, "in"), object(src, "out")
	withs, isList := src["with"].([]any)
	if _, ok := src["with"]; ok && !isList {
		fail("shape", "with holds [name, expression] pairs")
	}
	for _, k := range sorted(params) {
		d := define(params[k], "param "+k, "number", "angle", "boolean", "select")
		if (d.Type == "number" || d.Type == "angle") && (d.Min == nil || d.Max == nil) {
			fail("shape", "param %s needs min and max", k)
		}
		d.check(d.start(), "param "+k)
		f.Params[k] = d
		add(k, func(m *Machine) any { return m.Params[k] })
	}
	first := &scope{names: maps.Clone(names.names)}
	for _, k := range sorted(in) {
		d := define(in[k], "in "+k, "number", "boolean", "pulse")
		d.check(d.rest(), "in "+k)
		f.In[k] = d
		add(k, func(m *Machine) any { return m.In[k] })
	}
	for _, k := range sorted(state) {
		f.init = append(f.init, named{k, build(state[k], first)})
	}
	for _, k := range sorted(state) {
		add(k, func(m *Machine) any { return m.State[k] })
	}
	f.withs = len(withs)
	for i, w := range withs {
		p, _ := w.([]any)
		if len(p) != 2 {
			fail("shape", "with holds [name, expression] pairs")
		}
		n, ok := p[0].(string)
		if !ok {
			fail("shape", "with holds [name, expression] pairs")
		}
		deep, c := depth(p[1], known, 0)+1, compile(p[1], names, &f.slots)
		add(n, func(m *Machine) any {
			if m.known[i] == nil {
				m.known[i] = c(m)
			}
			return m.known[i]
		})
		known[n] = deep
	}
	for _, k := range sorted(turn) {
		if _, ok := state[k]; !ok {
			fail("name", "the turn changes %q, which is not in the state", k)
		}
		f.turn = append(f.turn, named{k, build(turn[k], names)})
	}
	for _, k := range sorted(out) {
		o, _ := out[k].(map[string]any)
		v, ok := o["value"]
		for p, x := range o {
			ok = ok && (p == "value" || p == "type" && typeOf(x) == "string")
		}
		if !ok || !isName.MatchString(k) {
			fail("shape", "out %s needs a name, a type and a value", k)
		}
		f.out = append(f.out, named{k, build(v, names)})
	}
	if s, ok := src["same"]; ok {
		f.same = build(s, names)
	}
	if _, ok := src["view"]; ok {
		f.readView(object(src, "view"), names, build)
	}
	f.Digest = hashHex([]byte(whole))
	return f, nil
}

func (f *Form) readView(v map[string]any, names *scope, build func(any, *scope) code) {
	box, _ := v["box"].([]any)
	marks, ok := v["marks"].([]any)
	if len(v) != 2 || len(box) != 4 || !ok {
		fail("shape", "a view has a box [x, y, width, height] and marks")
	}
	for _, n := range box {
		x, ok := n.(float64)
		if !ok {
			fail("shape", "a view has a box [x, y, width, height] and marks")
		}
		f.box = append(f.box, x)
	}
	for _, x := range marks {
		k, _ := x.(map[string]any)
		kind, _ := k["mark"].(string)
		if must[kind] == nil {
			fail("shape", "a mark is one of path, circle, box, text, field")
		}
		for _, p := range must[kind] {
			if _, ok := k[p]; !ok {
				fail("shape", "%s needs %s", kind, p)
			}
		}
		for p := range k {
			if kind == "field" && has(notOnField, p) || !has(common, p) && !has(must[kind], p) && !has(may[kind], p) {
				fail("shape", "%s has no %s", kind, p)
			}
		}
		for _, p := range []string{"fill", "stroke"} {
			if c, ok := k[p]; ok {
				if s, _ := c.(string); Colours[s] == "" {
					fail("shape", "there is no colour %v", c)
				}
			}
		}
		if c, ok := k["close"]; ok && typeOf(c) != "boolean" {
			fail("shape", "close is true or false")
		}
		if a, ok := k["anchor"]; ok && a != "start" && a != "middle" && a != "end" {
			fail("shape", "anchor is start, middle or end")
		}
		d, mine := drawn{src: k, f: map[string]code{}}, names
		if e, ok := k["each"]; ok {
			l, _ := e.([]any)
			if len(l) != 2 {
				fail("shape", "each is [name, list]")
			}
			n, _ := l[0].(string)
			if !isName.MatchString(n) {
				fail("shape", "each is [name, list]")
			}
			if names.find(n) != nil {
				fail("name", "%q is already the name of something here", n)
			}
			d.list, d.slot = build(l[1], names), 0
			d.slot = f.slots
			f.slots++
			mine = names.with(n, func(m *Machine) any { return m.slot[d.slot] })
		}
		for _, p := range worked {
			if e, ok := k[p]; ok {
				d.f[p] = build(e, mine)
			}
		}
		f.marks = append(f.marks, d)
	}
}
