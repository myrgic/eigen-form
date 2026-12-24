package eigenform

import "sort"

// Options for a run. In tells the form things: before turn At is taken, counted from 0, it hears Say.
type Options struct {
	Params map[string]any
	In     []Told
	Room   int
}
type Told struct {
	At  int
	Say map[string]any
}

// Result of a run. End is "settled", "cycle" (with its Period) or "room". Head names the whole run: the same form,
// params and ins give the same head everywhere.
type Result struct {
	End           string
	Turns, Period int
	State, Out    map[string]any
	Genesis, Head string
	Ledger        []map[string]any
	Work          int
	SVG           string
}

// Machine is a form in time, for a host that takes the turns itself.
type Machine struct {
	Form          *Form
	Params, In    map[string]any
	State         map[string]any
	End           string
	Turns, Period int
	Genesis, Head string
	Ledger        []map[string]any
	Work          int

	slot, known []any
	left, seq   int
	key         string
	past        map[string]int
	told        map[string]any
}

func (m *Machine) spend(n int) {
	if m.left -= n; m.left < 0 {
		fail("work", "one turn takes too much work")
	}
}

// fresh lets go of all but the state, so nothing else is held from one turn to the next.
func (m *Machine) fresh() { m.left = Work; clear(m.known); clear(m.slot) }
func (m *Machine) keyOf() string {
	m.fresh()
	if m.Form.same != nil {
		return digest(m.Form.same(m))
	}
	return digest(m.State)
}

// append adds a block in the shape of a CogBlock.
func (m *Machine) append(from, kind string, payload map[string]any) {
	b := map[string]any{"v": 1, "seq": m.seq, "ts": m.Turns, "from": from, "type": kind, "payload": payload, "prev": []any{m.Head}}
	m.seq++
	m.Head = digest(b)
	b["hash"] = m.Head
	m.Ledger = append(m.Ledger, b)
}

// Start sets a form up at turn 0.
func (f *Form) Start(params map[string]any) (m *Machine, err error) {
	defer catch(&err)
	m = &Machine{Form: f, Params: map[string]any{}, In: map[string]any{}, slot: make([]any, f.slots), known: make([]any, f.withs), told: map[string]any{}}
	for _, k := range sorted(params) {
		if _, ok := f.Params[k]; !ok {
			fail("name", "there is no param %s", k)
		}
	}
	for _, k := range sorted(f.Params) {
		d := f.Params[k]
		v, given := params[k]
		if !given {
			v = d.start()
		}
		v = d.check(v, "param "+k)
		if d.Lock != nil && v != d.Lock {
			fail("range", "param %s is fixed", k)
		}
		m.Params[k] = v
	}
	for k, d := range f.In {
		m.In[k] = d.check(d.rest(), "in "+k)
	}
	m.Genesis = digest(map[string]any{"form": f.Digest, "params": m.Params})
	m.Head = m.Genesis
	m.fresh()
	first := map[string]any{}
	for _, s := range f.init {
		first[s.name] = s.f(m)
	}
	m.State = first
	m.key = m.keyOf()
	m.past = map[string]int{m.key: 0}
	m.append("system", "start", map[string]any{"form": f.Digest, "id": f.ID, "params": m.Params, "state": digest(m.State)})
	return m, nil
}

// Set tells the form something. It is seen from the next turn on; a pulse, by that turn only.
func (m *Machine) Set(name string, v any) (err error) {
	defer catch(&err)
	d, ok := m.Form.In[name]
	if !ok {
		fail("name", "there is no in %s", name)
	}
	m.told[name] = d.check(v, "in "+name)
	return nil
}

func (m *Machine) hear() {
	news := map[string]any{}
	for k, d := range m.Form.In {
		v, ok := m.told[k]
		if !ok {
			if v = m.In[k]; d.Type == "pulse" {
				v = false
			}
		}
		if v != m.In[k] {
			news[k], m.In[k] = v, v
		}
	}
	clear(m.told)
	if len(news) > 0 {
		m.append("in", "act", news)
		m.past, m.End, m.Period = map[string]int{m.key: m.Turns}, "", 0
	}
}

// Pending says whether the form has yet to hear something, or to hear a pulse end.
func (m *Machine) Pending() bool {
	for k, d := range m.Form.In {
		if d.Type == "pulse" && m.In[k] == true {
			return true
		}
	}
	return len(m.told) > 0
}

// Step takes one turn. After it, m.End is "settled", "cycle" or "".
func (m *Machine) Step() (err error) {
	defer catch(&err)
	m.hear()
	m.fresh()
	before, next := m.State, make(map[string]any, len(m.State))
	for k, v := range before {
		next[k] = v
	}
	for _, t := range m.Form.turn {
		next[t.name] = t.f(m)
	}
	m.Work += Work - m.left
	m.Turns++
	m.State = next
	k := m.keyOf()
	if k == m.key {
		m.State, m.End, m.Period = before, "settled", 0
	} else if m.End != "cycle" {
		if at, ok := m.past[k]; ok {
			m.End, m.Period = "cycle", m.Turns-at
			clear(m.past)
		} else {
			m.End = ""
			m.past[k] = m.Turns
		}
	}
	m.key = k
	if m.Form.same != nil {
		k = digest(m.State)
	} // else it is k already: what settled is the same state
	m.append("form", "tick", map[string]any{"state": k})
	return nil
}

// Out works out what the form offers to others.
func (m *Machine) Out() (out map[string]any, err error) {
	defer catch(&err)
	m.fresh()
	out = map[string]any{}
	for _, o := range m.Form.out {
		out[o.name] = o.f(m)
	}
	weigh(out)
	return out, nil
}

// Run runs a form to its end.
func (f *Form) Run(o Options) (*Result, error) {
	m, err := f.Start(o.Params)
	if err != nil {
		return nil, err
	}
	room, later, end := o.Room, append([]Told(nil), o.In...), ""
	if room == 0 {
		room = f.Room
	}
	if room < 1 {
		return nil, &Error{"range", "room is a whole number, 1 or more"}
	}
	sort.SliceStable(later, func(i, j int) bool { return later[i].At < later[j].At })
	for end == "" {
		if m.Turns >= room {
			end = "room"
			break
		}
		for ; len(later) > 0 && later[0].At <= m.Turns; later = later[1:] {
			for _, k := range sorted(later[0].Say) {
				if err := m.Set(k, later[0].Say[k]); err != nil {
					return nil, err
				}
			}
		}
		if err := m.Step(); err != nil {
			return nil, err
		}
		if len(later) == 0 && !m.Pending() {
			end = m.End
		}
	}
	m.append("system", "end", map[string]any{"end": end, "turns": m.Turns, "period": m.Period})
	r := &Result{End: end, Turns: m.Turns, Period: m.Period, State: m.State, Genesis: m.Genesis, Head: m.Head, Ledger: m.Ledger, Work: m.Work}
	if r.Out, err = m.Out(); err != nil {
		return nil, err
	}
	r.SVG, err = m.SVG()
	return r, err
}
