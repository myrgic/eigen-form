package eigenform

import (
	"fmt"
	"math"
	"regexp"
	"strings"
)

// Error is what is wrong with a form, or with what it was asked to do. Code is the same in every implementation.
type Error struct{ Code, Message string }

func (e *Error) Error() string { return e.Message }

func fail(code, message string, args ...any) { panic(&Error{code, fmt.Sprintf(message, args...)}) }

func catch(err *error) {
	if r := recover(); r != nil {
		e, ok := r.(*Error)
		if !ok {
			panic(r)
		}
		*err = e
	}
}

// Work is what a turn, a key or a drawing may cost, counted in evaluated nodes. No single value may weigh more either.
const Work = 5_000_000

// How deep a value or an expression may nest, the most turns a form may ask for, and the longest canonical text of a
// form in bytes.
const (
	Deep = 256
	Room = 100_000
	Long = 1 << 20
)

// units is the length of a text as JavaScript counts it.
func units(s string) (n int) {
	for _, r := range s {
		if n++; r > 0xffff {
			n++
		}
	}
	return n
}

func typeOf(v any) string {
	switch v.(type) {
	case float64:
		return "number"
	case bool:
		return "boolean"
	case string:
		return "string"
	case []any:
		return "list"
	case *Field:
		return "field"
	}
	return "nothing"
}

func need[T any](v any, op string) T {
	t, ok := v.(T)
	if !ok {
		var want T
		fail("type", "%s needs a %s, not a %s", op, typeOf(any(want)), typeOf(v))
	}
	return t
}
func num(v any, op string) float64 { return need[float64](v, op) }
func finite(v float64, op string) float64 {
	if v-v != 0 {
		fail("number", "%s left the numbers", op)
	}
	return v
}
func finite32(v float32, op string) float32 { finite(float64(v), op); return v }
func whole(v any, op string) float64 {
	n := num(v, op)
	if n != math.Floor(n) || math.Abs(n) > 1<<53 {
		fail("number", "%s needs a whole number", op)
	}
	return n
}
func index(l []any, i any, op string) int {
	n := whole(i, op)
	if n < 0 || n >= float64(len(l)) {
		fail("range", "%s: there is no item %s", op, numberText(n))
	}
	return int(n)
}
func side(v any, op string) int {
	n := whole(v, op)
	if n < 1 || n > 1024 {
		fail("range", "%s takes sides of 1 to 1024", op)
	}
	return int(n)
}

type word struct {
	lo, hi int
	f      func(a []any, m *Machine) any
}

const many = math.MaxInt

func over(op string, f func(x, y float64) float64) func([]any, *Machine) any {
	return func(a []any, _ *Machine) any {
		r := num(a[0], op)
		for _, v := range a[1:] {
			r = finite(f(r, num(v, op)), op)
		}
		return r
	}
}
func order(op string, f func(x, y float64) bool) func([]any, *Machine) any {
	return func(a []any, _ *Machine) any { x := num(a[0], op); return f(x, num(a[1], op)) }
}

// The words of the language that are functions of their values. Each is described in SPEC.md.
var plain = map[string]word{
	"+": {2, many, over("+", func(x, y float64) float64 { return x + y })},
	"-": {1, 2, func(a []any, _ *Machine) any {
		if len(a) == 1 {
			return 0 - num(a[0], "-")
		}
		x := num(a[0], "-")
		return finite(x-num(a[1], "-"), "-")
	}},
	"*":   {2, many, over("*", func(x, y float64) float64 { return x * y })},
	"/":   {2, 2, over("/", func(x, y float64) float64 { return x / y })},
	"mod": {2, 2, over("mod", floorMod)},
	"min": {2, many, over("min", func(x, y float64) float64 {
		if y < x {
			return y
		}
		return x
	})},
	"max": {2, many, over("max", func(x, y float64) float64 {
		if y > x {
			return y
		}
		return x
	})},
	"abs": {1, 1, func(a []any, _ *Machine) any {
		if x := num(a[0], "abs"); x < 0 {
			return 0 - x
		}
		return a[0]
	}},
	"floor": {1, 1, func(a []any, _ *Machine) any { return math.Floor(num(a[0], "floor")) }},
	"round": {2, 2, func(a []any, _ *Machine) any {
		p, d := 1.0, whole(a[1], "round")
		if d < 0 || d > 12 {
			fail("range", "round keeps 0 to 12 places")
		}
		for ; d > 0; d-- {
			p *= 10
		}
		return finite(math.Floor(finite(float64(num(a[0], "round")*p), "round")+0.5)/p, "round")
	}},
	"sqrt": {1, 1, func(a []any, _ *Machine) any {
		x := num(a[0], "sqrt")
		if x < 0 {
			fail("number", "sqrt needs 0 or more")
		}
		return math.Sqrt(x)
	}},
	"sin": {1, 1, func(a []any, _ *Machine) any { return circular(num(a[0], "sin"), 0) }},
	"cos": {1, 1, func(a []any, _ *Machine) any { return circular(num(a[0], "cos"), 1) }},
	"exp": {1, 1, func(a []any, _ *Machine) any { return exp(num(a[0], "exp")) }},
	"chance": {1, many, func(a []any, _ *Machine) any {
		for _, v := range a {
			whole(v, "chance")
		}
		return chance(a)
	}},
	"<":  {2, 2, order("<", func(x, y float64) bool { return x < y })},
	"<=": {2, 2, order("<=", func(x, y float64) bool { return x <= y })},
	">":  {2, 2, order(">", func(x, y float64) bool { return x > y })},
	">=": {2, 2, order(">=", func(x, y float64) bool { return x >= y })},
	"=": {2, 2, func(a []any, m *Machine) any {
		t := typeOf(a[0])
		if t != typeOf(a[1]) || t == "list" || t == "field" {
			fail("type", "= cannot compare a %s with a %s", t, typeOf(a[1]))
		}
		if s, ok := a[0].(string); ok {
			m.spend(units(s))
		}
		return a[0] == a[1]
	}},
	"mark": {0, many, func(a []any, _ *Machine) any {
		marked := false
		for _, v := range a {
			marked = need[bool](v, "mark") || marked
		}
		return !marked
	}},
	"list": {0, many, func(a []any, _ *Machine) any { return a }},
	"len":  {1, 1, func(a []any, _ *Machine) any { return float64(len(need[[]any](a[0], "len"))) }},
	"at":   {2, 2, func(a []any, _ *Machine) any { l := need[[]any](a[0], "at"); return l[index(l, a[1], "at")] }},
	"set": {3, 3, func(a []any, m *Machine) any {
		l := need[[]any](a[0], "set")
		i := index(l, a[1], "set")
		m.spend(len(l))
		c := append([]any(nil), l...)
		c[i] = a[2]
		return c
	}},
	"range": {1, 1, func(a []any, m *Machine) any {
		n := whole(a[0], "range")
		if n < 0 {
			fail("range", "range needs 0 or more")
		}
		m.spend(int(n))
		l := make([]any, int(n))
		for i := range l {
			l[i] = float64(i)
		}
		return l
	}},
	"flat": {1, 1, func(a []any, m *Machine) any {
		l, n := need[[]any](a[0], "flat"), 0
		m.spend(len(l))
		for _, p := range l {
			n += len(need[[]any](p, "flat"))
		}
		m.spend(n)
		o := make([]any, 0, n)
		for _, p := range l {
			o = append(o, p.([]any)...)
		}
		return o
	}},
	"join": {1, many, func(a []any, m *Machine) any {
		t := make([]string, len(a))
		for i, v := range a {
			if x, ok := v.(float64); ok {
				t[i] = numberText(x)
			} else {
				t[i] = need[string](v, "join")
			}
		}
		for _, s := range t { // paid one by one: counting a long text takes time too
			m.spend(units(s))
		}
		return strings.Join(t, "")
	}},
	"get": {3, 3, func(a []any, _ *Machine) any {
		f := need[*Field](a[0], "get")
		x := math.Floor(num(a[1], "get"))
		return f.At(x, math.Floor(num(a[2], "get")))
	}},
	"size": {1, 1, func(a []any, _ *Machine) any {
		f := need[*Field](a[0], "size")
		return []any{float64(f.W), float64(f.H)}
	}},
	"total": {1, 1, func(a []any, m *Machine) any {
		f, s := need[*Field](a[0], "total"), 0.0
		m.spend(len(f.Data))
		for _, v := range f.Data {
			s += float64(v)
		}
		return s
	}},
	"relax":   {2, 2, relax},
	"deposit": {4, 4, deposit},
}

func relax(a []any, m *Machine) any {
	f, keep := need[*Field](a[0], "relax"), num(a[1], "relax")
	m.spend(len(f.Data))
	o := newField(f.W, f.H)
	for y := 0; y < f.H; y++ {
		for x := 0; x < f.W; x++ {
			s := 0.0
			for v := max(0, y-1); v <= min(f.H-1, y+1); v++ {
				for u := max(0, x-1); u <= min(f.W-1, x+1); u++ {
					s += float64(f.Data[v*f.W+u])
				}
			}
			o.Data[y*f.W+x] = finite32(float32(float64(s/9)*keep), "relax")
		}
	}
	return o
}

func deposit(a []any, m *Machine) any {
	f, places := need[*Field](a[0], "deposit"), need[[]any](a[1], "deposit")
	amount, most := num(a[2], "deposit"), num(a[3], "deposit")
	m.spend(len(f.Data) + len(places))
	o := &Field{f.W, f.H, append([]float32(nil), f.Data...)}
	for _, p := range places {
		l := need[[]any](p, "deposit")
		if len(l) < 2 {
			fail("range", "deposit needs places of [x, y]")
		}
		x, y := math.Floor(num(l[0], "deposit")), math.Floor(num(l[1], "deposit"))
		if x < 0 || x >= float64(f.W) || y < 0 || y >= float64(f.H) {
			continue
		}
		i := int(y)*f.W + int(x)
		v := float64(o.Data[i]) + amount
		if !(v < most) {
			v = most
		}
		o.Data[i] = finite32(float32(v), "deposit")
	}
	return o
}

var isName = regexp.MustCompile(`^[a-z][A-Za-z0-9]{0,31}$`)

type code func(m *Machine) any

// scope is the names an expression can use. One inside another sees the names of both.
type scope struct {
	names map[string]code
	up    *scope
}

func (s *scope) find(n string) code {
	for ; s != nil; s = s.up {
		if f := s.names[n]; f != nil {
			return f
		}
	}
	return nil
}
func (s *scope) with(n string, f code) *scope { return &scope{map[string]code{n: f}, s} }

// depth is how deep an expression goes, counting on through the working names it uses, so that nothing here can run out
// of stack.
func depth(e any, known map[string]int, at int) int {
	most := at
	if s, ok := e.(string); ok {
		most += known[s]
	}
	if most > Deep {
		fail("range", "an expression nests more than %d deep", Deep)
	}
	if l, _ := e.([]any); len(l) > 1 {
		for _, x := range l[1:] {
			most = max(most, depth(x, known, at+1))
		}
	}
	return most
}

func node(f code) code {
	return func(m *Machine) any {
		if m.left--; m.left < 0 {
			fail("work", "one turn takes too much work")
		}
		return f(m)
	}
}

func compile(e any, names *scope, slots *int) code {
	switch e := e.(type) {
	case float64:
		if e == 0 {
			e = 0 // -0 is written 0, so it is 0
		}
		return node(func(*Machine) any { return e })
	case bool:
		return node(func(*Machine) any { return e })
	case string:
		f := names.find(e)
		if f == nil {
			fail("name", "nothing here is called %q", e)
		}
		return node(f)
	}
	l, _ := e.([]any)
	if len(l) == 0 {
		fail("shape", "an expression is a number, true, false, a name, or a list that starts with a word")
	}
	op, ok := l[0].(string)
	if !ok {
		fail("shape", "an expression is a number, true, false, a name, or a list that starts with a word")
	}
	a := l[1:]
	count := func(lo, hi int) {
		if len(a) < lo || len(a) > hi {
			fail("arity", "%s does not take %d", op, len(a))
		}
	}
	bind := func(news ...any) (*scope, []int) {
		inner, at := names, []int{}
		for _, n := range news {
			s, ok := n.(string)
			if !ok || !isName.MatchString(s) {
				fail("shape", "%s needs a name like \"x\"", op)
			}
			if inner.find(s) != nil {
				fail("name", "%q is already the name of something here", s)
			}
			i := *slots
			*slots++
			inner, at = inner.with(s, func(m *Machine) any { return m.slot[i] }), append(at, i)
		}
		return inner, at
	}
	if w, ok := plain[op]; ok {
		count(w.lo, w.hi)
		c := make([]code, len(a))
		for i, x := range a {
			c[i] = compile(x, names, slots)
		}
		return node(func(m *Machine) any {
			v := make([]any, len(c))
			for i, f := range c {
				v[i] = f(m)
			}
			return w.f(v, m)
		})
	}
	marks := func(x ...any) []any { return append([]any{"mark"}, x...) }
	switch op {
	case "str":
		count(1, 1)
		s, ok := a[0].(string)
		if !ok {
			fail("shape", "str holds a text")
		}
		return node(func(*Machine) any { return s })
	case "not":
		count(1, 1)
		return compile(marks(a...), names, slots)
	case "or":
		count(1, many)
		return compile(marks(marks(a...)), names, slots)
	case "and":
		count(1, many)
		o := marks()
		for _, x := range a {
			o = append(o, marks(x))
		}
		return compile(o, names, slots)
	case "if":
		count(3, 3)
		c, y, n := compile(a[0], names, slots), compile(a[1], names, slots), compile(a[2], names, slots)
		return node(func(m *Machine) any {
			if need[bool](c(m), "if") {
				return y(m)
			}
			return n(m)
		})
	case "let":
		count(3, 3)
		v := compile(a[1], names, slots)
		inner, at := bind(a[0])
		body := compile(a[2], inner, slots)
		return node(func(m *Machine) any { m.slot[at[0]] = v(m); return body(m) })
	case "map":
		count(3, 3)
		l := compile(a[1], names, slots)
		inner, at := bind(a[0])
		body := compile(a[2], inner, slots)
		return node(func(m *Machine) any {
			v := need[[]any](l(m), "map")
			o := make([]any, len(v))
			for i, x := range v {
				m.slot[at[0]] = x
				o[i] = body(m)
			}
			return o
		})
	case "fold":
		count(5, 5)
		l, first := compile(a[2], names, slots), compile(a[3], names, slots)
		inner, at := bind(a[0], a[1])
		body := compile(a[4], inner, slots)
		return node(func(m *Machine) any {
			v := need[[]any](l(m), "fold")
			r := first(m)
			for _, x := range v {
				m.slot[at[0]], m.slot[at[1]] = r, x
				r = body(m)
			}
			return r
		})
	case "grid":
		count(5, 5)
		w, h := compile(a[2], names, slots), compile(a[3], names, slots)
		inner, at := bind(a[0], a[1])
		body := compile(a[4], inner, slots)
		return node(func(m *Machine) any {
			W := side(w(m), "grid")
			o := newField(W, side(h(m), "grid"))
			for y := 0; y < o.H; y++ {
				for x := 0; x < W; x++ {
					m.slot[at[0]], m.slot[at[1]] = float64(x), float64(y)
					o.Data[y*W+x] = finite32(float32(num(body(m), "grid")), "grid")
				}
			}
			return o
		})
	}
	fail("name", "there is no word %q", op)
	return nil
}

// Evaluate works out one expression by itself, and says what it cost.
func Evaluate(e any) (value any, work int, err error) {
	defer catch(&err)
	weigh(e)
	depth(e, nil, 0)
	slots := 0
	f := compile(e, nil, &slots)
	m := &Machine{slot: make([]any, slots), left: Work}
	value = f(m)
	return value, Work - m.left, nil
}
