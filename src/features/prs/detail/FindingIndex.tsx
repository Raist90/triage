import { ChevronRight } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { cx } from "../../../lib/cx";
import {
  REVIEW_SEVERITY_ORDER,
  type ReviewFinding,
  type ReviewSeverity,
} from "../../../lib/types";

const dots: Record<ReviewSeverity, string> = {
  blocking: "bg-danger",
  warning: "bg-syn-number",
  nitpick: "bg-syn-type",
  praise: "bg-accent",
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
  return (
    <div className="mt-3 text-meta">
      <div className="mb-1 flex items-center gap-2 font-medium text-fg-body">
        Findings{" "}
        <span className="font-mono text-[11px] text-fg-muted">
          {findings.length}
        </span>
        {open !== null && (
          <button
            type="button"
            className="ml-auto rounded-md px-1.5 py-1 text-fg-muted hover:bg-line"
            onClick={() => {
              setOpen(null);
              first.current?.focus();
            }}
          >
            Collapse files
          </button>
        )}
      </div>
      {groups.map(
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
                className="flex w-full items-center gap-1.5 rounded-md py-2 text-left hover:bg-line"
              >
                <ChevronRight
                  aria-hidden
                  className={cx(
                    "size-3 shrink-0 text-fg-muted",
                    expanded && "rotate-90",
                  )}
                />
                <span className="min-w-0 font-medium wrap-anywhere">
                  <span className="sr-only">{file}</span>
                  <span aria-hidden>{label}</span>
                </span>
                <span className="font-mono text-[11px] text-fg-muted">
                  {rows.length}
                </span>
                <span className="ml-auto flex shrink-0 flex-col items-end text-[11px]">
                  {security && <span className="font-semibold">Security</span>}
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
                  const name =
                    f.severity +
                    " · " +
                    f.category +
                    " · " +
                    f.title +
                    " L" +
                    f.line;
                  return (
                    <button
                      type="button"
                      key={f.id}
                      title={name}
                      aria-label={name}
                      aria-current={active === f.id || undefined}
                      onClick={() => {
                        setActive(f.id);
                        onFocusFinding(f);
                      }}
                      className="flex w-full items-start gap-[9px] rounded-md py-1.5 pr-1 pl-3.5 text-left leading-[17px] text-fg-body hover:bg-line aria-current:bg-line"
                    >
                      <span
                        aria-hidden
                        className={cx(
                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                          dots[f.severity],
                        )}
                      />
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {f.category === "security" && (
                          <strong>Security · </strong>
                        )}
                        {f.title}
                      </span>
                      <span className="font-mono text-[11px] text-fg-muted">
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
    rows.sort(
      (a, b) => Number(security(b)) - Number(security(a)) || rank(a) - rank(b),
    );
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
