package diff

import "math"

// FileReview is the deterministic focus score and band for one file.
type FileReview struct {
	Score int    `json:"score"`
	Band  string `json:"band" enum:"high,medium,low" doc:"Focus band derived from the score"`
}

const (
	bandHigh   = "high"
	bandMedium = "medium"
	bandLow    = "low"
	scoreScale = 8.0
)

// Prioritize ranks files by changed lines, file kind and status.
func Prioritize(files []File) {
	for index := range files {
		file := &files[index]
		points := math.Sqrt(float64(file.Additions+file.Deletions)) * 0.75
		score := int(math.Round(points * kindFactor(file.Kinds) * statusFactor(file.Status) * scoreScale))
		band := bandLow
		switch {
		case score >= 55:
			band = bandHigh
		case score >= 20:
			band = bandMedium
		}
		file.Review = &FileReview{Score: min(score, 100), Band: band}
	}
}

func contains(values []string, wanted string) bool {
	for _, value := range values {
		if value == wanted {
			return true
		}
	}
	return false
}

func kindFactor(kinds []string) float64 {
	factor := 1.0
	for _, kind := range kinds {
		switch kind {
		case KindGenerated:
			return 0
		case KindDocs:
			factor = math.Min(factor, 0.1)
		case KindTest:
			factor = math.Min(factor, 0.35)
		}
	}
	return factor
}

func statusFactor(status string) float64 {
	switch status {
	case "removed":
		return 1.3
	case "added":
		return 0.9
	default:
		return 1
	}
}
