package eigenform

import (
	"math"
	"strings"
)

func n2(v float64) string {
	r := math.Floor(finite(float64(v*100), "drawing")+0.5) / 100
	return numberText(r)
}

var xml = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

func colour(c string) string { return "var(--su-" + c + "," + Colours[c] + ")" }

func pair(v any, what string) (x, y float64) {
	l := need[[]any](v, what)
	if len(l) < 2 {
		fail("range", "%s needs [x, y]", what)
	}
	return num(l[0], what), num(l[1], what)
}

const levels = 12

// SVG draws the form as it is now.
func (m *Machine) SVG() (svg string, err error) {
	defer catch(&err)
	m.fresh()
	f, box := m.Form, m.Form.box
	var b strings.Builder
	w := func(s ...string) {
		for _, x := range s {
			b.WriteString(x)
		}
	}
	if box == nil {
		box = []float64{0, 0, 1, 1}
	}
	w(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="`, n2(box[0]), " ", n2(box[1]), " ", n2(box[2]), " ", n2(box[3]), `" role="img" aria-label="`, xml.Replace(f.Title), `">`)
	var paint []func() // every mark is worked out before the first is drawn, so that both engines meet the same error first
	for _, d := range f.marks {
		each := []any{nil}
		if d.list != nil {
			each = need[[]any](d.list(m), "each")
		}
		for _, v := range each {
			if d.list != nil {
				m.slot[d.slot] = v
			}
			if c := d.f["when"]; c != nil && !need[bool](c(m), "when") {
				continue
			}
			paint = append(paint, d.draw(m, box, &b))
		}
	}
	for _, p := range paint {
		p()
	}
	w("</svg>")
	return b.String(), nil
}

func (d drawn) draw(m *Machine, box []float64, b *strings.Builder) func() {
	w := func(s ...string) {
		for _, x := range s {
			b.WriteString(x)
		}
	}
	number := func(p string, otherwise float64) float64 {
		if c := d.f[p]; c != nil {
			return num(c(m), p)
		}
		return otherwise
	}
	kind := d.src["mark"].(string)
	var points [][2]float64
	var field *Field
	var x, y float64
	low, high := 0.0, 0.0
	switch kind {
	case "path":
		l := need[[]any](d.f["points"](m), "points")
		m.spend(len(l))
		points = make([][2]float64, len(l))
		for i, p := range l {
			points[i][0], points[i][1] = pair(p, "points")
		}
	case "field":
		field = need[*Field](d.f["field"](m), "field")
		m.spend(len(field.Data))
		low, high = number("low", 0), number("high", 0)
	default:
		x, y = pair(d.f["at"](m), "at")
	}
	r := number("r", 0)
	var sw, sh, size float64
	if kind == "box" {
		sw, sh = pair(d.f["size"](m), "size")
	} else {
		size = number("size", 6)
	}
	corner := number("corner", 0)
	text := ""
	if c := d.f["text"]; c != nil {
		switch t := c(m).(type) {
		case float64:
			text = numberText(t)
		default:
			text = need[string](t, "text")
		}
		m.spend(units(text))
	}
	width := number("width", 1)
	tone := number("tone", 1)
	look := func() {
		if c, ok := d.src["fill"].(string); ok {
			w(`fill="`, colour(c), `"`)
		} else {
			w(`fill="none"`)
		}
		if c, ok := d.src["stroke"].(string); ok {
			w(` stroke="`, colour(c), `" stroke-width="`, n2(width), `" stroke-linecap="round" stroke-linejoin="round"`)
		}
		if d.f["tone"] != nil {
			w(` opacity="`, n2(tone), `"`)
		}
	}
	return func() {
		switch kind {
		case "path":
			for i, p := range points {
				if i == 0 {
					w(`<path d="M`)
				} else {
					w("L")
				}
				w(n2(p[0]), " ", n2(p[1]))
			}
			if len(points) > 0 {
				if d.src["close"] == true {
					w("Z")
				}
				w(`" `)
				look()
				w("/>")
			}
		case "circle":
			w(`<circle cx="`, n2(x), `" cy="`, n2(y), `" r="`, n2(r), `" `)
			look()
			w("/>")
		case "box":
			w(`<rect x="`, n2(x), `" y="`, n2(y), `" width="`, n2(sw), `" height="`, n2(sh), `"`)
			if d.f["corner"] != nil {
				w(` rx="`, n2(corner), `"`)
			}
			w(" ")
			look()
			w("/>")
		case "text":
			anchor, ok := d.src["anchor"].(string)
			if !ok {
				anchor = "middle"
			}
			w(`<text x="`, n2(x), `" y="`, n2(y), `" font-size="`, n2(size), `" text-anchor="`, anchor, `" `)
			look()
			w(">", xml.Replace(text), "</text>")
		case "field":
			sx, sy := box[2]/float64(field.W), box[3]/float64(field.H)
			var runs [levels + 1]strings.Builder
			level := func(v float32) int {
				t := math.Floor(float64(float64((float64(v)-low)/(high-low))*levels) + 0.5)
				if t >= levels {
					return levels
				}
				if t > 0 {
					return int(t)
				}
				return 0
			}
			at := func(o, i, s float64) string { return n2(o + float64(i*s)) }
			for y := 0; y < field.H; y++ {
				for x := 0; x < field.W; {
					l, e := level(field.Data[y*field.W+x]), x+1
					for e < field.W && level(field.Data[y*field.W+e]) == l {
						e++
					}
					if l > 0 {
						left := at(box[0], float64(x), sx)
						runs[l].WriteString("M" + left + " " + at(box[1], float64(y), sy) + "H" + at(box[0], float64(e), sx) + "V" + at(box[1], float64(y+1), sy) + "H" + left + "Z")
					}
					x = e
				}
			}
			fill, ok := d.src["fill"].(string)
			if !ok {
				fill = "on-floor"
			}
			for l := range runs {
				if runs[l].Len() > 0 {
					w(`<path d="`, runs[l].String(), `" fill="`, colour(fill), `" opacity="`, n2(float64(l)/levels), `"/>`)
				}
			}
		}
	}
}
