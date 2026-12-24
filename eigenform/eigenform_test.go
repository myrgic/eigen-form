package eigenform

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
)

type vectors struct {
	Cases []struct {
		E     any
		Value string
		Work  int
		Error string
	}
	Forms []struct{ Text, End, Head, SVG, Error string }
	Runs  []struct {
		Form                string
		Params              map[string]any
		Room                int
		In                  [][2]json.RawMessage
		End                 string
		Turns, Period, Work int
		Head, Out, SVG      string
	}
}

func shared(t *testing.T) (v vectors) {
	b, err := os.ReadFile("vectors.json")
	if err == nil {
		err = json.Unmarshal(b, &v)
	}
	if err != nil || len(v.Cases) == 0 || len(v.Forms) == 0 || len(v.Runs) == 0 {
		t.Fatal("no vectors", err)
	}
	return v
}

func TestCases(t *testing.T) {
	for _, c := range shared(t).Cases {
		v, work, err := Evaluate(c.E)
		code := ""
		if e, ok := err.(*Error); ok {
			code = e.Code
		}
		if code != c.Error || (code == "" && (digest(v) != c.Value || work != c.Work)) {
			t.Errorf("%v: got %v, work %d, error %q; want work %d, error %q", fmt.Sprint(c.E), v, work, code, c.Work, c.Error)
		}
	}
}

func TestForms(t *testing.T) {
	for _, c := range shared(t).Forms {
		var r *Result
		f, err := Read([]byte(c.Text))
		if err == nil {
			r, err = f.Run(Options{})
		}
		name := c.Text[:min(len(c.Text), 300)]
		if e, ok := err.(*Error); ok {
			if e.Code != c.Error {
				t.Errorf("%s: %s (%v), want %q", name, e.Code, e, c.Error)
			}
		} else if err != nil || c.Error != "" {
			t.Errorf("%s: %v, want %q", name, err, c.Error)
		} else if r.End != c.End || r.Head != c.Head || hashHex([]byte(r.SVG)) != c.SVG {
			t.Errorf("%s: another run", name)
		}
	}
}

func packed(t *testing.T, manifest string, more ...string) []byte {
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	add := func(name, text string) {
		w, err := z.Create(name)
		if err == nil {
			_, err = w.Write([]byte(text))
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	add("mimetype", "application/vnd.monengine.pack")
	add("pack.json", manifest)
	for i := 0; i < len(more); i += 2 {
		add(more[i], more[i+1])
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestPreregIsFixed(t *testing.T) {
	f, err := Read([]byte(`{"apiVersion":"eigenform/v1","kind":"Form","id":"a","title":"A","room":2,"state":{},"turn":{},"params":{"p":{"type":"number","min":0,"max":9,"prereg":3}}}`))
	if err != nil {
		t.Fatal(err)
	}
	for v, want := range map[any]string{3: "", 4: "range", "x": "type"} {
		_, err := f.Start(map[string]any{"p": v})
		if e, _ := err.(*Error); (e == nil) != (want == "") || e != nil && e.Code != want {
			t.Errorf("%v: %v, want %q", v, err, want)
		}
	}
}

func TestPacksAreHeldToTheirManifest(t *testing.T) {
	text, _ := library.ReadFile("forms/koch.form.json")
	const path = "forms/koch.form.json"
	entry := func(hash string) string {
		return fmt.Sprintf(`{"path":%q,"bytes":%d,"sha256":%q}`, path, len(text), hash)
	}
	list := func(files ...string) string {
		return `{"apiVersion":"pack.monengine/v1","kind":"Pack","files":[` + strings.Join(files, ",") + `]}`
	}
	good := entry(hashHex(text))
	if forms, err := ReadPack(packed(t, list(good), path, string(text))); err != nil || forms["koch"] == nil {
		t.Error("a good pack was refused:", err)
	}
	for name, b := range map[string][]byte{
		"listed twice":   packed(t, list(good, good), path, string(text)),
		"held twice":     packed(t, list(good), path, string(text), path, string(text)),
		"not there":      packed(t, list(good)),
		"not listed":     packed(t, list(good), path, string(text), "more.json", "{}"),
		"another hash":   packed(t, list(entry(strings.Repeat("0", 64))), path, string(text)),
		"another case":   packed(t, strings.Replace(list(good), "files", "Files", 1), path, string(text)),
		"itself listed":  packed(t, list(good, `{"path":"mimetype"}`), path, string(text)),
		"too large":      packed(t, list(good), path, string(text)+strings.Repeat(" ", 4<<20)),
		"not a pack":     packed(t, "{}"),
		"nothing at all": nil,
	} {
		if _, err := ReadPack(b); err == nil {
			t.Errorf("%s: it was read", name)
		}
	}
}

func TestRuns(t *testing.T) {
	for _, c := range shared(t).Runs {
		t.Run(c.Form, func(t *testing.T) {
			t.Parallel()
			f, err := Library(c.Form)
			if err != nil {
				t.Fatal(err)
			}
			o := Options{Params: c.Params, Room: c.Room}
			for _, in := range c.In {
				var s Told
				if json.Unmarshal(in[0], &s.At) != nil || json.Unmarshal(in[1], &s.Say) != nil {
					t.Fatal("bad in")
				}
				o.In = append(o.In, s)
			}
			r, err := f.Run(o)
			if err != nil {
				t.Fatal(err)
			}
			if r.End != c.End || r.Turns != c.Turns || r.Period != c.Period || r.Work != c.Work {
				t.Errorf("%s %v: %s after %d, period %d, work %d; want %s after %d, period %d, work %d", c.Form, c.Params, r.End, r.Turns, r.Period, r.Work, c.End, c.Turns, c.Period, c.Work)
			}
			if r.Head != c.Head {
				t.Errorf("%s %v: another head, so some turn went differently", c.Form, c.Params)
			}
			if digest(r.Out) != c.Out {
				t.Errorf("%s %v: another out", c.Form, c.Params)
			}
			if hashHex([]byte(r.SVG)) != c.SVG {
				t.Errorf("%s %v: another drawing", c.Form, c.Params)
			}
		})
	}
}

func TestLibraryIsWholeAndInVectors(t *testing.T) {
	seen := map[string]bool{}
	for _, c := range shared(t).Runs {
		seen[c.Form] = true
	}
	for _, id := range IDs() {
		f, err := Library(id)
		if err != nil || f.ID != id || !seen[id] {
			t.Errorf("%s: %v, in vectors: %v", id, err, seen[id])
		}
	}
}

// The product and the sum here round differently when they are fused into one step.
func TestProductsAreNotFused(t *testing.T) {
	x := 1 + math.Ldexp(1, -30)
	if got := horner([]float64{-1, x}, x); got != float64(x*x)-1 || got == math.FMA(x, x, -1) {
		t.Errorf("horner was fused: %v", got)
	}
}

func FuzzReadNeverPanics(f *testing.F) {
	for _, id := range IDs() {
		b, _ := library.ReadFile("forms/" + id + ".form.json")
		f.Add(b)
	}
	f.Fuzz(func(t *testing.T, b []byte) {
		if form, err := Read(b); err == nil {
			_, _ = form.Run(Options{Room: 2})
		}
	})
}
