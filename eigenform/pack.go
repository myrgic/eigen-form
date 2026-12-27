package eigenform

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"regexp"
)

var inPack = regexp.MustCompile(`^forms/([a-z0-9-]+)\.form\.json$`)

// ReadPack reads the forms in a .mon file (MonEngine's pack.monengine/v1). Every form is held to the size and the hash
// that the manifest gives for it.
func ReadPack(pack []byte) (map[string]*Form, error) {
	z, err := zip.NewReader(bytes.NewReader(pack), int64(len(pack)))
	if err != nil {
		return nil, err
	}
	const most, all = 4 << 20, 16 << 20
	if len(z.File) > 512 {
		return nil, &Error{"range", "a pack holds at most 512 files"}
	}
	held, sum := map[string]*zip.File{}, uint64(0)
	for _, f := range z.File {
		if held[f.Name] != nil {
			return nil, &Error{"shape", "two files are called " + f.Name}
		}
		if sum += f.UncompressedSize64; f.UncompressedSize64 > most || sum > all {
			return nil, &Error{"range", "the pack is too large"}
		}
		held[f.Name] = f
	}
	read := func(name string) ([]byte, error) {
		if held[name] == nil {
			return nil, &Error{"shape", "the pack has no " + name}
		}
		f, err := held[name].Open()
		if err != nil {
			return nil, err
		}
		defer f.Close()
		return io.ReadAll(f) // archive/zip gives no more than the size that was added up above
	}
	if kind, err := read("mimetype"); err != nil || string(bytes.TrimSpace(kind)) != "application/vnd.monengine.pack" {
		return nil, &Error{"shape", "this is not a .mon pack"}
	}
	text, err := read("pack.json")
	if err != nil {
		return nil, err
	}
	var manifest map[string]any // and not a struct, which would take "Files" for "files"
	if err := json.Unmarshal(text, &manifest); err != nil {
		return nil, err
	}
	files, ok := manifest["files"].([]any)
	if manifest["apiVersion"] != "pack.monengine/v1" || manifest["kind"] != "Pack" || !ok {
		return nil, &Error{"shape", "the manifest is not pack.monengine/v1"}
	}
	forms, listed := map[string]*Form{}, map[string]bool{"mimetype": true, "pack.json": true}
	for _, x := range files {
		f, _ := x.(map[string]any)
		path, _ := f["path"].(string)
		if listed[path] || held[path] == nil {
			return nil, &Error{"shape", "the manifest lists a file twice, or one that is not there"}
		}
		listed[path] = true
		id := inPack.FindStringSubmatch(path)
		if id == nil {
			continue
		}
		b, err := read(path)
		if err != nil {
			return nil, err
		}
		if f["bytes"] != float64(len(b)) || f["sha256"] != hashHex(b) {
			return nil, &Error{"shape", path + " does not match the manifest"}
		}
		form, err := Read(b)
		if err != nil {
			return nil, err
		}
		if form.ID != id[1] {
			return nil, &Error{"name", path + " holds a form called " + form.ID}
		}
		forms[form.ID] = form
	}
	for name := range held {
		if !listed[name] {
			return nil, &Error{"shape", "the pack holds " + name + " but does not list it"}
		}
	}
	return forms, nil
}
