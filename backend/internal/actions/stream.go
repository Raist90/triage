package actions

import (
	"encoding/json"
	"errors"
	"strings"
)

// streamUpdate is the minimal interpretation of one stream line. Unknown event
// types are ignored.
type streamUpdate struct {
	text  string
	final *finalResult
}

type finalResult struct {
	markdown     string
	structured   json.RawMessage
	usage        Usage
	isError      bool
	errorMessage string
}

// streamParser turns one CLI's NDJSON output into text deltas and a final
// answer. Claude emits a terminal result event; OpenCode emits step events and
// the answer must be accumulated from text parts.
type streamParser interface {
	parse(line []byte) (streamUpdate, error)
	final() *finalResult
}

func newStreamParser(opencode bool) streamParser {
	if opencode {
		return &opencodeParser{}
	}
	return &claudeParser{}
}

type claudeParser struct {
	last *finalResult
}

func (p *claudeParser) parse(line []byte) (streamUpdate, error) {
	update, err := parseStreamLine(line)
	if update.final != nil {
		p.last = update.final
	}
	return update, err
}

func (p *claudeParser) final() *finalResult { return p.last }

type opencodeParser struct {
	text  strings.Builder
	usage Usage
	// failure is the message from an error event; it is not the final answer.
	failure string
}

type opencodeEvent struct {
	Type string `json:"type"`
	Part struct {
		Type   string  `json:"type"`
		Text   string  `json:"text"`
		Cost   float64 `json:"cost"`
		Tokens struct {
			Input  int `json:"input"`
			Output int `json:"output"`
		} `json:"tokens"`
	} `json:"part"`
	Error struct {
		Message string `json:"message"`
	} `json:"error"`
}

func (p *opencodeParser) parse(line []byte) (streamUpdate, error) {
	if len(line) == 0 {
		return streamUpdate{}, nil
	}
	var event opencodeEvent
	if err := json.Unmarshal(line, &event); err != nil {
		return streamUpdate{}, errors.New("actions: malformed opencode stream line")
	}
	switch event.Type {
	case "text":
		if event.Part.Type != "" && event.Part.Type != "text" {
			return streamUpdate{}, nil
		}
		if event.Part.Text == "" {
			return streamUpdate{}, nil
		}
		p.text.WriteString(event.Part.Text)
		return streamUpdate{text: event.Part.Text}, nil
	case "step_finish":
		p.usage.InputTokens += event.Part.Tokens.Input
		p.usage.OutputTokens += event.Part.Tokens.Output
		p.usage.TotalCostUSD += event.Part.Cost
	case "error":
		p.failure = event.Error.Message
	}
	return streamUpdate{}, nil
}

func (p *opencodeParser) final() *finalResult {
	if p.failure == "" && strings.TrimSpace(p.text.String()) == "" {
		// No terminal answer. Returning nil lets the runner use stderr and the
		// exit status, instead of failing later with "no valid JSON".
		return nil
	}
	if p.failure == "" {
		return &finalResult{markdown: p.text.String(), usage: p.usage}
	}
	return &finalResult{
		markdown:     p.text.String(),
		usage:        p.usage,
		isError:      true,
		errorMessage: p.failure,
	}
}

type streamLine struct {
	Type    string `json:"type"`
	Message struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	} `json:"message"`
	Result string `json:"result"`
	// StructuredOutput is present when the CLI ran with --json-schema. Older
	// CLI versions put the same object in Result instead; review.Parse accepts
	// both.
	StructuredOutput json.RawMessage `json:"structured_output"`
	TotalCostUSD     float64         `json:"total_cost_usd"`
	IsError          bool            `json:"is_error"`
	Usage            struct {
		InputTokens  int `json:"input_tokens"`
		OutputTokens int `json:"output_tokens"`
	} `json:"usage"`
}

// parseStreamLine interprets one line. A malformed line is an error the caller
// can ignore; it never fails the job by itself.
func parseStreamLine(line []byte) (streamUpdate, error) {
	if len(line) == 0 {
		return streamUpdate{}, nil
	}
	var event streamLine
	if err := json.Unmarshal(line, &event); err != nil {
		return streamUpdate{}, errors.New("actions: malformed stream line")
	}

	switch event.Type {
	case "assistant":
		var text string
		for _, block := range event.Message.Content {
			if block.Type == "text" {
				text += block.Text
			}
		}
		return streamUpdate{text: text}, nil

	case "result":
		usage := Usage{
			InputTokens:  event.Usage.InputTokens,
			OutputTokens: event.Usage.OutputTokens,
			TotalCostUSD: event.TotalCostUSD,
		}
		return streamUpdate{final: &finalResult{
			markdown:   event.Result,
			structured: event.StructuredOutput,
			usage:      usage,
			isError:    event.IsError,
		}}, nil

	default:
		return streamUpdate{}, nil
	}
}
