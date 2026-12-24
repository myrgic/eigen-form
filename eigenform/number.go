package eigenform

import (
	"math"
	"strconv"
)

// Numbers that are the same everywhere. The language of a form has its own sin, cos and exp, because the standard ones
// may differ in the last digit. Go may also fuse x*y + z into one operation, which rounds once instead of twice; the
// explicit float64() around each product forbids that (see "Floating-point operators" in the Go specification). Do not
// remove one: on arm64, and on amd64 at GOAMD64=v3, the results would stop matching.

var sinC = [...]float64{-1.66666666666666324348e-01, 8.33333333332248946124e-03, -1.98412698298579493134e-04, 2.75573137070700676789e-06, -2.50507602534068634195e-08, 1.58969099521155010221e-10}
var cosC = [...]float64{4.16666666666666019037e-02, -1.38888888888741095749e-03, 2.48015872894767294178e-05, -2.75573143513906633035e-07, 2.08757232129817482790e-09, -1.13596475577881948265e-11}

const (
	twoOverPi  float64 = 6.36619772367581382433e-01
	pi1        float64 = 1.57079632673412561417e+00
	pi2        float64 = 6.07710050630396597660e-11
	pi3        float64 = 2.02226624879595063154e-21
	ln2Hi      float64 = 6.93147180369123816490e-01
	ln2Lo      float64 = 1.90821492927058770002e-10
	oneOverLn2 float64 = 1.44269504088896338700e+00
)

func horner(c []float64, z float64) float64 {
	s := c[len(c)-1]
	for i := len(c) - 2; i >= 0; i-- {
		s = float64(s*z) + c[i]
	}
	return s
}

func circular(x, shift float64) float64 {
	if !(x >= -1e6 && x <= 1e6) {
		fail("number", "sin and cos take -1000000 to 1000000")
	}
	k := math.Floor(float64(x*twoOverPi) + 0.5)
	r := ((x - float64(k*pi1)) - float64(k*pi2)) - float64(k*pi3)
	z := float64(r * r)
	q := math.Mod(math.Mod(k+shift, 4)+4, 4)
	var v float64
	if q == 1 || q == 3 {
		v = (1 - float64(z*0.5)) + float64(float64(z*z)*horner(cosC[:], z))
	} else {
		v = r + float64(float64(r*z)*horner(sinC[:], z))
	}
	if q > 1 {
		return -v
	}
	return v
}

func exp(x float64) float64 {
	if x < -700 {
		return 0
	}
	if !(x <= 700) {
		fail("number", "exp takes 700 at most")
	}
	k := math.Floor(float64(x*oneOverLn2) + 0.5)
	r := (x - float64(k*ln2Hi)) - float64(k*ln2Lo)
	s := 1.0
	for i := 14; i > 0; i-- {
		s = 1 + float64(float64(r*s)/float64(i))
	}
	by := 2.0
	if k < 0 {
		by = 0.5
	}
	for i := math.Abs(k); i > 0; i-- {
		s *= by
	}
	return s
}

func chance(whole []any) float64 {
	h := uint32(0x9e3779b9)
	for _, w := range whole {
		h = (h ^ uint32(int64(w.(float64)))) * 0x85ebca6b
		h ^= h >> 13
		h *= 0xc2b2ae35
		h ^= h >> 16
	}
	t := h + 0x6d2b79f5
	t = (t ^ t>>15) * (t | 1)
	t ^= t + (t^t>>7)*(t|61)
	return float64(t^t>>14) / 4294967296
}

func floorMod(x, y float64) float64 { return x - float64(y*math.Floor(x/y)) }

// numberText writes a number as JavaScript does (RFC 8785).
func numberText(f float64) string {
	if f == 0 {
		return "0"
	}
	if a := math.Abs(f); a >= 1e-6 && a < 1e21 {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	s := strconv.FormatFloat(f, 'e', -1, 64) // 1e-07, 1.5e+21
	n := len(s)
	if s[n-2] == '0' && (s[n-3] == '-' || s[n-3] == '+') {
		s = s[:n-2] + s[n-1:]
	}
	return s
}
