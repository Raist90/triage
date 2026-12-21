package review

import (
	"reflect"
	"testing"
)

func dismissFinding(id string, severity Severity, dismissed bool) Finding {
	return Finding{ID: id, Severity: severity, Dismissed: dismissed}
}

func TestActiveAndDismissedFindingsSplitOnFlag(t *testing.T) {
	review := Review{Findings: []Finding{
		dismissFinding("F1", SeverityBlocking, false),
		dismissFinding("F2", SeverityWarning, true),
		dismissFinding("F3", SeverityPraise, true),
	}}

	active := ActiveFindings(review)
	if got := []string{active[0].ID}; !reflect.DeepEqual(got, []string{"F1"}) || len(active) != 1 {
		t.Fatalf("active = %v, want [F1]", active)
	}
	dismissed := DismissedFindings(review)
	if len(dismissed) != 2 || dismissed[0].ID != "F2" || dismissed[1].ID != "F3" {
		t.Fatalf("dismissed = %v, want [F2 F3]", dismissed)
	}

	empty := ActiveFindings(Review{})
	if empty == nil || len(empty) != 0 {
		t.Fatalf("active on empty review = %v, want empty non-nil slice", empty)
	}
}

func TestEffectiveVerdict(t *testing.T) {
	storedUnsafe := Verdict{SafeToMerge: false, Summary: "Needs work."}
	storedSafe := Verdict{SafeToMerge: true, Summary: "Safe."}

	cases := []struct {
		name   string
		review Review
		want   Verdict
	}{
		{
			name:   "no dismissed findings keeps the stored verdict",
			review: Review{Verdict: storedUnsafe, Findings: []Finding{dismissFinding("F1", SeverityBlocking, false)}},
			want:   storedUnsafe,
		},
		{
			name:   "a dismissed blocking finding with active warnings clears the verdict",
			review: Review{Verdict: storedUnsafe, Findings: []Finding{dismissFinding("F1", SeverityBlocking, true), dismissFinding("F2", SeverityWarning, false)}},
			want:   Verdict{SafeToMerge: true, Summary: "Needs work."},
		},
		{
			name:   "one active blocking finding left keeps the verdict unsafe",
			review: Review{Verdict: storedUnsafe, Findings: []Finding{dismissFinding("F1", SeverityBlocking, true), dismissFinding("F2", SeverityBlocking, false)}},
			want:   storedUnsafe,
		},
		{
			name:   "a dismissed warning does not clear the verdict",
			review: Review{Verdict: storedUnsafe, Findings: []Finding{dismissFinding("F1", SeverityWarning, true), dismissFinding("F2", SeverityBlocking, false)}},
			want:   storedUnsafe,
		},
		{
			name:   "an already safe stored verdict is unchanged",
			review: Review{Verdict: storedSafe, Findings: []Finding{dismissFinding("F1", SeverityWarning, true)}},
			want:   storedSafe,
		},
		{
			name: "overridden survives a dismissal-cleared verdict",
			review: Review{
				Verdict:  Verdict{SafeToMerge: false, Summary: "Server said safe.", Overridden: true},
				Findings: []Finding{dismissFinding("F1", SeverityBlocking, true)},
			},
			want: Verdict{SafeToMerge: true, Summary: "Server said safe.", Overridden: true},
		},
		{
			name:   "all findings dismissed with a blocking one clears the verdict",
			review: Review{Verdict: storedUnsafe, Findings: []Finding{dismissFinding("F1", SeverityBlocking, true)}},
			want:   Verdict{SafeToMerge: true, Summary: "Needs work."},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := EffectiveVerdict(tc.review); got != tc.want {
				t.Fatalf("EffectiveVerdict() = %+v, want %+v", got, tc.want)
			}
			if tc.review.Verdict != (Verdict{SafeToMerge: tc.review.Verdict.SafeToMerge, Summary: tc.review.Verdict.Summary, Overridden: tc.review.Verdict.Overridden}) {
				t.Fatalf("EffectiveVerdict mutated the stored verdict: %+v", tc.review.Verdict)
			}
		})
	}
}
