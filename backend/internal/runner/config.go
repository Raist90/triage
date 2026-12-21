// Package runner stores the command approved in Settings separately from config.json.
package runner

import (
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/atomicfile"
)

// Keep distinct schema names in the generated API.
type Config = RunnerConfig
type View = RunnerView

type RunnerConfig struct {
	Executable string            `json:"executable"`
	Args       []string          `json:"args" nullable:"false"`
	Env        map[string]string `json:"env" nullable:"false"`
}

type RunnerView struct {
	Executable string   `json:"executable"`
	Args       []string `json:"args" nullable:"false"`
	Env        []string `json:"env" nullable:"false"`
}

func (c RunnerConfig) View() View {
	names := make([]string, 0, len(c.Env))
	for name := range c.Env {
		names = append(names, name)
	}
	slices.Sort(names)
	return View{Executable: c.Executable, Args: append([]string{}, c.Args...), Env: names}
}

type approval struct {
	RunnerConfig
	ApprovedAt time.Time `json:"approvedAt"`
}

var envName = regexp.MustCompile("^[A-Za-z_][A-Za-z0-9_]*$")

func (c RunnerConfig) Validate() error {
	if !filepath.IsAbs(c.Executable) || strings.ContainsAny(c.Executable, "\x00\r\n") {
		return errors.New("enter an absolute executable path")
	}
	for _, arg := range c.Args {
		if strings.ContainsAny(arg, "\x00\r\n") {
			return errors.New("enter one argument per line")
		}
	}
	for name, value := range c.Env {
		upper := strings.ToUpper(name)
		if !envName.MatchString(name) || strings.HasPrefix(upper, "TRIAGE_") || upper == "GITHUB_TOKEN" || upper == "LINEAR_API_KEY" {
			return errors.New("invalid or reserved environment variable name")
		}
		if value == "" || strings.ContainsRune(value, 0) {
			return errors.New("enter a value for each new environment variable")
		}
	}
	return nil
}

func Load(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	var a approval
	if json.Unmarshal(data, &a) != nil || a.ApprovedAt.IsZero() {
		return Config{}, errors.New("invalid runner approval")
	}
	if err := a.Validate(); err != nil {
		return Config{}, err
	}
	return a.RunnerConfig, nil
}

func Save(path string, c Config) error {
	// A blank value retains a saved variable. Omitted names are removed.
	for _, value := range c.Env {
		if value != "" {
			continue
		}
		prior, err := Load(path)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		c.Env = maps.Clone(c.Env)
		for key, value := range c.Env {
			if value == "" {
				c.Env[key] = prior.Env[key]
			}
		}
		break
	}
	if err := c.Validate(); err != nil {
		return err
	}
	data, err := json.Marshal(approval{c, time.Now().UTC()})
	if err != nil {
		return err
	}
	return atomicfile.WriteFile(path, data)
}
