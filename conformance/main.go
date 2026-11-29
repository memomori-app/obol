package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"text/template"
)

type testCase struct {
	Template   string            `json:"template"`
	Data       json.RawMessage   `json:"data,omitempty"`
	Options    []string          `json:"options,omitempty"`
	Delims     []string          `json:"delims,omitempty"`
	Templates  map[string]string `json:"templates,omitempty"`
	Output     *string           `json:"output,omitempty"`
	ParseError string            `json:"parseError,omitempty"`
	ExecError  string            `json:"execError,omitempty"`
}

type suite struct {
	Data  json.RawMessage `json:"data"`
	Cases []testCase      `json:"cases"`
}

var funcs = template.FuncMap{
	"upper":  strings.ToUpper,
	"add":    func(a, b int) int { return a + b },
	"repeat": strings.Repeat,
	"list":   func(items ...any) []any { return items },
	"fail":   func(message string) (string, error) { return "", errors.New(message) },
}

func decode(raw json.RawMessage) (any, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, err
	}
	return typed(value), nil
}

func typed(value any) any {
	switch value := value.(type) {
	case json.Number:
		if n, err := value.Int64(); err == nil {
			return int(n)
		}
		f, _ := value.Float64()
		return f
	case []any:
		for i := range value {
			value[i] = typed(value[i])
		}
	case map[string]any:
		for key := range value {
			value[key] = typed(value[key])
		}
	}
	return value
}

func run(c *testCase, shared json.RawMessage) error {
	raw := c.Data
	if raw == nil {
		raw = shared
	}
	data, err := decode(raw)
	if err != nil {
		return err
	}
	root := template.New("test").Funcs(funcs).Option(c.Options...)
	if len(c.Delims) == 2 {
		root.Delims(c.Delims[0], c.Delims[1])
	}
	names := make([]string, 0, len(c.Templates))
	for name := range c.Templates {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		if _, err := root.New(name).Parse(c.Templates[name]); err != nil {
			c.ParseError = err.Error()
			return nil
		}
	}
	if _, err := root.Parse(c.Template); err != nil {
		c.ParseError = err.Error()
		return nil
	}
	var out strings.Builder
	if err := root.Execute(&out, data); err != nil {
		c.ExecError = err.Error()
		return nil
	}
	output := out.String()
	c.Output = &output
	return nil
}

func generate() error {
	source, err := os.ReadFile("cases.json")
	if err != nil {
		return err
	}
	var s suite
	if err := json.Unmarshal(source, &s); err != nil {
		return err
	}
	for i := range s.Cases {
		if err := run(&s.Cases[i], s.Data); err != nil {
			return fmt.Errorf("case %d: %w", i, err)
		}
	}
	var golden bytes.Buffer
	encoder := json.NewEncoder(&golden)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(s); err != nil {
		return err
	}
	return os.WriteFile("golden.json", golden.Bytes(), 0o644)
}

func main() {
	if err := generate(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
