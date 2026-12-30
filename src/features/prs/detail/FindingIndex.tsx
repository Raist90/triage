import { ChevronRight } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { severityDots, MAX_FINDING_CARDS } from "../review/findingLayout";
import { cx } from "../../../lib/cx";
import {
  REVIEW_SEVERITY_ORDER,
  type ReviewFinding,
  type ReviewSeverity,
} from "../../../lib/types";

const cards: Record<ReviewSeverity, string> = {
  blocking: "bg-blocking-card text-danger",
  warning: "bg-warning-card text-syn-number",
  nitpick: "bg-surface text-syn-type",
  praise: "bg-surface text-accent",
};

export function FindingIndex({
  findings,
  onFocusFinding,
}: {
  findings: ReviewFinding[];
  onFocusFinding: (finding: ReviewFinding) => void;
}) {
  const groups = useMemo(() => groupFindings(findings), [findings]);
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<string | null>(
    () => groups[0]?.file ?? null,
  );
  const [active, setActive] = useState<string | null>(null);
  if (open !== null && !groups.some((g) => g.file === open)) setOpen(null);
  if (active !== null && !findings.some((f) => f.id === active))
    setActive(null);
  if (!groups.length) return null;
  const compact = findings.length <= MAX_FINDING_CARDS;
  function focus(finding: ReviewFinding) {
    setActive(finding.id);
    onFocusFinding(finding);
  }
  return (
    <div className="mt-4 text-meta">
      <div className="flex h-7 items-center gap-2 px-2 text-fg-muted">
        Findings{" "}
        <span className="font-mono text-micro text-fg-muted">
          {findings.length}
        </span>
        {!compact && open !== null && (
          <button
            type="button"
            className="ml-auto rounded-sm px-1.5 py-0.75 text-fg-muted hover:bg-line"
            onClick={() => {
              setOpen(null);
              first.current?.focus();
            }}
          >
            Collapse files
          </button>
        )}
      </div>
      {compact
        ? groups
            .flatMap(({ label, rows }) => rows.map((f) => ({ label, f })))
            .sort((a, b) => compareFindings(a.f, b.f))
            .map(({ label, f }) => (
              <button
                type="button"
                key={f.id}
                aria-label={findingLabel(f)}
                aria-current={active === f.id || undefined}
                title={`${f.file}:${f.line} · ${f.title}`}
                onClick={() => focus(f)}
                className={cx(
                  "mx-2 mt-2 flex w-[calc(100%-16px)] flex-col gap-1.5 rounded-panel p-3 text-left wrap-anywhere first-of-type:mt-0.75 hover:inset-ring hover:inset-ring-line-strong aria-current:inset-ring aria-current:inset-ring-current motion-safe:transition-shadow motion-safe:duration-150",
                  cards[f.severity],
                )}
              >
                <span className="flex items-center gap-1.5 text-micro leading-4 font-medium capitalize">
                  <span
                    aria-hidden
                    className="size-1.5 rounded-full bg-current"
                  />
                  {f.severity} · {f.category}
                </span>
                <span className="font-display text-prose leading-5 font-semibold text-fg">
                  {f.title}
                </span>
                <span className="font-mono text-micro text-fg-muted">
                  {label}:{f.line} ↗
                </span>
              </button>
            ))
        : groups.map(
            ({ file, label, rows, security, blocking, warning }, index) => {
              const expanded = open === file;
              const controls = id + "-" + index;
              return (
                <div key={file}>
                  <button
                    type="button"
                    ref={index === 0 ? first : null}
                    aria-expanded={expanded}
                    aria-controls={controls}
                    title={file}
                    onClick={() => setOpen(expanded ? null : file)}
                    className="flex w-full items-center gap-[7px] rounded-sm p-2 text-left text-fg hover:bg-line"
                  >
                    <ChevronRight
                      aria-hidden
                      className={cx(
                        "size-3 shrink-0 text-fg-muted motion-safe:transition-transform motion-safe:duration-150",
                        expanded && "rotate-90",
                      )}
                    />
                    <span className="min-w-0 font-medium wrap-anywhere">
                      <span className="sr-only">{file}</span>
                      <span aria-hidden>{label}</span>
                    </span>
                    <span className="font-mono text-micro text-fg-muted">
                      {rows.length}
                    </span>
                    <span className="ml-auto flex shrink-0 flex-col items-end text-micro">
                      {security && (
                        <span className="font-semibold">Security</span>
                      )}
                      {blocking > 0 && (
                        <span className="text-danger">{blocking} blocking</span>
                      )}
                      {warning > 0 && (
                        <span className="text-syn-number">
                          {warning} warning{warning === 1 ? "" : "s"}
                        </span>
                      )}
                    </span>
                  </button>
                  <div id={controls} hidden={!expanded}>
                    {rows.map((f) => {
                      const name = findingLabel(f);
                      return (
                        <button
                          type="button"
                          key={f.id}
                          title={name}
                          aria-label={name}
                          aria-current={active === f.id || undefined}
                          onClick={() => focus(f)}
                          className="flex w-full items-start gap-[9px] rounded-sm py-1.5 pr-2 pl-3.5 text-left leading-[17px] text-fg-body hover:bg-line hover:text-fg aria-current:bg-line aria-current:text-fg"
                        >
                          <span
                            aria-hidden
                            className={cx(
                              "mt-1.5 size-1.5 shrink-0 rounded-full",
                              severityDots[f.severity],
                            )}
                          />
                          <span className="min-w-0 flex-1 wrap-anywhere">
                            {f.category === "security" && (
                              <strong>Security · </strong>
                            )}
                            {f.title}
                          </span>
                          <span className="font-mono text-micro text-fg-muted">
                            L{f.line}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            },
          )}
    </div>
  );
}

function findingLabel(f: ReviewFinding) {
  return `${f.severity} · ${f.category} · ${f.title} · ${f.file} L${f.line}`;
}

function compareFindings(a: ReviewFinding, b: ReviewFinding) {
  return (
    Number(b.category === "security") - Number(a.category === "security") ||
    REVIEW_SEVERITY_ORDER.indexOf(a.severity) -
      REVIEW_SEVERITY_ORDER.indexOf(b.severity)
  );
}
function groupFindings(findings: ReviewFinding[]) {
  const files = new Map<string, ReviewFinding[]>();
  const suffixes = new Map<string, number>();
  for (const f of findings) {
    let rows = files.get(f.file);
    if (!rows) {
      rows = [];
      files.set(f.file, rows);
      for (const suffix of pathSuffixes(f.file))
        suffixes.set(suffix, (suffixes.get(suffix) ?? 0) + 1);
    }
    rows.push(f);
  }
  const rank = (f: ReviewFinding) => REVIEW_SEVERITY_ORDER.indexOf(f.severity);
  const security = (f: ReviewFinding) => f.category === "security";
  return Array.from(files, ([file, rows]) => {
    rows.sort(compareFindings);
    return {
      file,
      rows,
      label: pathSuffixes(file).find((s) => suffixes.get(s) === 1) ?? file,
      security: rows.some(security),
      severity: rows.reduce((best, f) => Math.min(best, rank(f)), Infinity),
      blocking: rows.filter((f) => f.severity === "blocking").length,
      warning: rows.filter((f) => f.severity === "warning").length,
    };
  }).sort(
    (a, b) =>
      Number(b.security) - Number(a.security) || a.severity - b.severity,
  );
}

function pathSuffixes(file: string) {
  const parts = file.split("/");
  return parts.map((_, i) => parts.slice(-i - 1).join("/"));
}
