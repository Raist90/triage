package review

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// Parse turns the model's answer into a Review. structured is the result
// event's structured_output, which the CLI returns when --json-schema is in
// effect. text is the plain result field, which carries the same object as
// prose or a fenced block on CLI versions that do not emit structured_output.
// The structured field wins; text is the fallback.
//
// A syntactically valid object is not enough. The reply must carry both the
// verdict and the findings array, or an empty document would be sanitized into
// a clean "safe to merge" review. The schema flag enforces this for Claude;
// OpenCode has no such flag, so the server enforces it here.
func Parse(structured json.RawMessage, text string) (Review, error) {
	if len(structured) > 0 && !isJSONNull(structured) {
		parsed, err := decodeReview(structured)
		if err == nil {
			return parsed, nil
		}
		if json.Valid(structured) {
			return Review{}, err
		}
	}

	candidate := extractJSONObject(text)
	if candidate == "" {
		return Review{}, errors.New("review: model output has no JSON object")
	}
	return decodeReview([]byte(candidate))
}

// decodeReview checks the parts of the contract that decide whether the answer
// is a review at all, then unmarshals the whole document.
func decodeReview(data []byte) (Review, error) {
	var required struct {
		Verdict  json.RawMessage `json:"verdict"`
		Findings json.RawMessage `json:"findings"`
	}
	if err := json.Unmarshal(data, &required); err != nil {
		return Review{}, fmt.Errorf("review: decode model output: %w", err)
	}
	if len(required.Verdict) == 0 || isJSONNull(required.Verdict) {
		return Review{}, errors.New("review: model output has no verdict")
	}
	var verdict struct {
		SafeToMerge *bool `json:"safeToMerge"`
	}
	if err := json.Unmarshal(required.Verdict, &verdict); err != nil {
		return Review{}, fmt.Errorf("review: decode verdict: %w", err)
	}
	if verdict.SafeToMerge == nil {
		return Review{}, errors.New("review: model output has no verdict.safeToMerge")
	}
	if len(required.Findings) == 0 || isJSONNull(required.Findings) {
		return Review{}, errors.New("review: model output has no findings")
	}
	var findings []json.RawMessage
	if err := json.Unmarshal(required.Findings, &findings); err != nil {
		return Review{}, fmt.Errorf("review: model output findings is not an array: %w", err)
	}
	var parsed Review
	if err := json.Unmarshal(data, &parsed); err != nil {
		return Review{}, fmt.Errorf("review: decode model output: %w", err)
	}
	return parsed, nil
}

func isJSONNull(raw json.RawMessage) bool {
	return strings.TrimSpace(string(raw)) == "null"
}

// extractJSONObject strips an optional markdown fence and returns the substring
// from the first { to the last }. Prose around the object is discarded.
func extractJSONObject(text string) string {
	value := strings.TrimSpace(text)
	if value == "" {
		return ""
	}
	if strings.HasPrefix(value, "```") {
		if index := strings.IndexByte(value, '\n'); index >= 0 {
			value = value[index+1:]
		} else {
			return ""
		}
	}
	value = strings.TrimSpace(value)
	if strings.HasSuffix(value, "```") {
		value = strings.TrimSpace(strings.TrimSuffix(value, "```"))
	}
	start := strings.IndexByte(value, '{')
	end := strings.LastIndexByte(value, '}')
	if start < 0 || end <= start {
		return ""
	}
	return value[start : end+1]
}
