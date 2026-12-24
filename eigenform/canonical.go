package eigenform

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

func hashHex(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

// Canonical writes a value as canonical JSON: keys sorted, no space, numbers as JavaScript writes them. A field stands
// as its size and the hash of its bytes.
func Canonical(v any) (text string, err error) {
	defer catch(&err)
	return written(v), nil
}

func written(v any) string {
	weigh(v)
	var b strings.Builder
	canonical(&b, v)
	return b.String()
}

func digest(v any) string { return hashHex([]byte(written(v))) }

func canonical(b *strings.Builder, v any) {
	switch v := v.(type) {
	case bool:
		b.WriteString(strconv.FormatBool(v))
	case int:
		b.WriteString(strconv.Itoa(v))
	case float64:
		b.WriteString(numberText(v))
	case string:
		quote(b, v)
	case []any:
		b.WriteByte('[')
		for i, x := range v {
			if i > 0 {
				b.WriteByte(',')
			}
			canonical(b, x)
		}
		b.WriteByte(']')
	case *Field:
		b.WriteString(`{"field":[` + strconv.Itoa(v.W) + "," + strconv.Itoa(v.H) + `,"` + hashHex(v.bytes()) + `"]}`)
	case map[string]any:
		b.WriteByte('{')
		for i, k := range sorted(v) {
			if i > 0 {
				b.WriteByte(',')
			}
			quote(b, k)
			b.WriteByte(':')
			canonical(b, v[k])
		}
		b.WriteByte('}')
	}
}

// weigh holds a value to Work items and Deep levels before anything walks through it. Lists can share their parts, so a
// value that was cheap to make can be endless to write out: every part is counted as often as it is seen. A
// number weighs 8, for its digits; a text its characters; a field 100, for its hash, and its places; anything
// else 1.
func weigh(v any) {
	left := Work
	pay := func(n int) {
		if left -= n; left < 0 {
			fail("work", "a value is too large")
		}
	}
	text := func(s string) {
		pay(units(s))
		if !utf8.ValidString(s) {
			fail("shape", "a text holds half a character")
		}
	}
	var walk func(v any, at int)
	walk = func(v any, at int) {
		pay(1)
		deeper := func() {
			if at >= Deep {
				fail("range", "a value nests more than %d deep", Deep)
			}
		}
		switch v := v.(type) {
		case bool, int:
		case float64:
			pay(7)
			if math.IsNaN(v) || math.IsInf(v, 0) {
				fail("number", "not a number that JSON can hold")
			}
		case string:
			text(v)
		case *Field:
			pay(100 + len(v.Data)) // it is hashed each time
		case []any:
			deeper()
			for _, x := range v {
				walk(x, at+1)
			}
		case map[string]any:
			deeper()
			for _, k := range sorted(v) {
				text(k)
				walk(v[k], at+1)
			}
		default:
			fail("shape", "not a value that a form can hold")
		}
	}
	walk(v, 0)
}

func quote(b *strings.Builder, s string) {
	const hexits = "0123456789abcdef"
	b.WriteByte('"')
	for _, r := range s {
		switch {
		case r == '"' || r == '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		case r == '\b':
			b.WriteString(`\b`)
		case r == '\f':
			b.WriteString(`\f`)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\r':
			b.WriteString(`\r`)
		case r == '\t':
			b.WriteString(`\t`)
		case r < 0x20:
			b.WriteString(`\u00`)
			b.WriteByte(hexits[r>>4])
			b.WriteByte(hexits[r&15])
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
}

// sorted gives the keys in the order of RFC 8785: by UTF-16 units.
func sorted[V any](m map[string]V) []string {
	k := make([]string, 0, len(m))
	for n := range m {
		k = append(k, n)
	}
	sort.Slice(k, func(i, j int) bool {
		a, b := k[i], k[j]
		n := 0
		for n < len(a) && n < len(b) && a[n] == b[n] && a[n] < utf8.RuneSelf {
			n++
		}
		if a, b = a[n:], b[n:]; a == "" || b == "" || a[0] < utf8.RuneSelf && b[0] < utf8.RuneSelf {
			return a < b
		}
		return slices.Compare(utf16.Encode([]rune(a)), utf16.Encode([]rune(b))) < 0
	})
	return k
}

// Field is a layer of a medium: W x H numbers, kept as 32-bit floats, row by row.
type Field struct {
	W, H int
	Data []float32
}

func newField(w, h int) *Field { return &Field{w, h, make([]float32, w*h)} }

// At is the value at a place, and 0 beyond the edge.
func (f *Field) At(x, y float64) float64 {
	if x >= 0 && x < float64(f.W) && y >= 0 && y < float64(f.H) {
		return float64(f.Data[int(y)*f.W+int(x)])
	}
	return 0
}

func (f *Field) bytes() []byte {
	b := make([]byte, 4*len(f.Data))
	for i, v := range f.Data {
		if v == 0 {
			v = 0 // -0 is 0 here too
		}
		binary.LittleEndian.PutUint32(b[4*i:], math.Float32bits(v))
	}
	return b
}
