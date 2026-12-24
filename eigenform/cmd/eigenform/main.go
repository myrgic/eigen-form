// Command eigenform runs forms and draws them.
//
//	eigenform list
//	eigenform check my.form.json
//	eigenform run  torus-knot p=2 q=5
//	eigenform run  latch in@0:wake=true in@5:sleep=true
//	eigenform svg  koch depth=3 > koch.svg
//	eigenform html slime-mold > slime.html      a page with the drawing in it, that goes on where a browser can
//
// A form is an id from the library, a .form.json file, or id@pack.mon. room=N limits the turns, unless the form has a
// param of that name.
package main

import (
	"encoding/json"
	"fmt"
	"html"
	"os"
	"slices"
	"strconv"
	"strings"

	"github.com/myrgic/eigen-form/eigenform"
)

// taken are the attributes that <eigen-form> does not read a param from; see js/element.js.
var taken = strings.Fields("src rate paused style class id title lang dir hidden slot part role is tabindex")

func main() {
	if err := do(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "eigenform:", err)
		os.Exit(1)
	}
}

func do(a []string) error {
	if len(a) == 1 && a[0] == "list" {
		for _, id := range eigenform.IDs() {
			f, err := eigenform.Library(id)
			if err != nil {
				return err
			}
			fmt.Printf("%-12s %-8s %s\n", id, f.Family, f.Title)
		}
		return nil
	}
	if len(a) < 2 {
		return fmt.Errorf("use: list | check FORM | run FORM [param=value] [in@TURN:name=value] | svg FORM ... | html FORM ...")
	}
	f, err := open(a[1])
	if err != nil {
		return err
	}
	if a[0] == "check" {
		fmt.Println(f.ID, "is a form.", f.Digest)
		return nil
	}
	o, err := options(f, a[2:])
	if err != nil {
		return err
	}
	r, err := f.Run(o)
	if err != nil {
		return err
	}
	switch a[0] {
	case "run":
		out, err := eigenform.Canonical(r.Out)
		if err != nil {
			return err
		}
		b, _ := json.Marshal(map[string]any{"end": r.End, "turns": r.Turns, "period": r.Period, "work": r.Work, "genesis": r.Genesis, "head": r.Head, "out": json.RawMessage(out)})
		fmt.Println(string(b))
	case "svg":
		fmt.Println(r.SVG)
	case "html":
		src, _ := json.Marshal(f.Source) // json.Marshal writes < as \u003c, so the form cannot close the script
		attrs := ""
		if o.Room > 0 || len(o.In) > 0 {
			return fmt.Errorf("html takes params alone: the page starts at turn 0 and hears what it is told there")
		}
		for k, v := range o.Params {
			for other := range o.Params {
				if other != k && strings.EqualFold(other, k) {
					return fmt.Errorf("HTML cannot tell %s from %s: set them in the page with el.param()", k, other)
				}
			}
			if slices.Contains(taken, strings.ToLower(k)) {
				return fmt.Errorf("HTML uses the name %s already: leave it out here, and set it in the page with el.param(%q, ...)", k, k)
			}
			attrs += fmt.Sprintf(` %s="%s"`, strings.ToLower(k), html.EscapeString(text(v)))
		}
		fmt.Printf("<!DOCTYPE html>\n<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\n<script type=\"module\" src=\"element.js\"></script>\n<eigen-form%s>%s<script type=\"application/json\">%s</script></eigen-form>\n", attrs, r.SVG, src)
	default:
		return fmt.Errorf("there is no command %s", a[0])
	}
	return nil
}

func open(name string) (*eigenform.Form, error) {
	if id, pack, ok := strings.Cut(name, "@"); ok {
		b, err := os.ReadFile(pack)
		if err != nil {
			return nil, err
		}
		forms, err := eigenform.ReadPack(b)
		if err != nil {
			return nil, err
		}
		if forms[id] == nil {
			return nil, fmt.Errorf("%s has no form %s", pack, id)
		}
		return forms[id], nil
	}
	if strings.HasSuffix(name, ".json") {
		b, err := os.ReadFile(name)
		if err != nil {
			return nil, err
		}
		return eigenform.Read(b)
	}
	return eigenform.Library(name)
}

// text is a value as an attribute holds it.
func text(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	s, _ := eigenform.Canonical(v)
	return s
}

func options(f *eigenform.Form, a []string) (o eigenform.Options, err error) {
	o.Params = map[string]any{}
	for _, s := range a {
		k, text, ok := strings.Cut(s, "=")
		if !ok {
			return o, fmt.Errorf("%s: write name=value", s)
		}
		var v any = text
		if f.Params[k].Type == "select" {
			o.Params[k] = text
			continue
		}
		if n, err := strconv.ParseFloat(text, 64); err == nil {
			v = n
		} else if text == "true" || text == "false" {
			v = text == "true"
		}
		if _, param := f.Params["room"]; k == "room" && !param {
			if o.Room, err = strconv.Atoi(text); err != nil || o.Room < 1 {
				return o, fmt.Errorf("room is a whole number, 1 or more")
			}
			continue
		}
		if at, ok := strings.CutPrefix(k, "in@"); ok {
			n, name, ok := strings.Cut(at, ":")
			turn, err := strconv.Atoi(n)
			if !ok || err != nil {
				return o, fmt.Errorf("%s: write in@TURN:name=value", s)
			}
			o.In = append(o.In, eigenform.Told{At: turn, Say: map[string]any{name: v}})
			continue
		}
		o.Params[k] = v
	}
	return o, nil
}
