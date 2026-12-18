package mcp

import (
	"encoding/json"
	"fmt"
)

// rejectUnknownArguments checks closed objects declared in the tool schema.
// Handlers remain responsible for required values, types and domain rules.
func rejectUnknownArguments(raw json.RawMessage, schema map[string]any, path string) error {
	switch schema["type"] {
	case "object":
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw, &fields); err != nil {
			return Errorf("invalid_input", "%s must be an object", path)
		}
		properties, _ := schema["properties"].(map[string]any)
		closed := schema["additionalProperties"] == false
		for name, value := range fields {
			property, known := properties[name]
			if !known && closed {
				return Errorf("invalid_input", "%s contains unknown field %q", path, name)
			}
			child, _ := property.(map[string]any)
			if err := rejectUnknownArguments(value, child, path+"."+name); err != nil {
				return err
			}
		}
	case "array":
		items, ok := schema["items"].(map[string]any)
		if !ok {
			return nil
		}
		var values []json.RawMessage
		if err := json.Unmarshal(raw, &values); err != nil {
			return Errorf("invalid_input", "%s must be an array", path)
		}
		for index, value := range values {
			if err := rejectUnknownArguments(value, items, fmt.Sprintf("%s[%d]", path, index)); err != nil {
				return err
			}
		}
	}
	return nil
}
