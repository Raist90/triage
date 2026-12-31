import { ChevronRight, Layers } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import { failing, pending, prKey, type DeckPR } from "./deck";
import type { StackRow } from "./DeckRow";

export function PRStack({
  members,
  liveRows,
  targets,
  expanded,
  selectedPR,
  toggle,
  pick,
  renderRow,
}: {
  members: DeckPR[];
  liveRows: Map<string, DeckPR>;
  targets: Map<string, DeckPR[]>;
  expanded: boolean;
  selectedPR: string | null;
  toggle: () => void;
  pick: (key: string) => void;
  renderRow: (pr: DeckPR, stack: StackRow) => ReactNode;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const base = members[members.length - 1];
  const rows = expanded ? members : [base];
  const graph = connectors(rows, targets);
  const highlighted =
    expanded && hovered ? targets.get(hovered)?.[0] : undefined;
  const source = rows.findIndex((pr) => prKey(pr) === hovered);
  const joined =
    highlighted &&
    source >= 0 &&
    rows[source + 1] === highlighted &&
    hovered !== selectedPR &&
    prKey(highlighted) !== selectedPR;
  const outgoing = graph[source]?.find(
    (line) => line.part === "start" || line.part === "join",
  );
  return (
    <div
      role="presentation"
      onMouseLeave={() => setHovered(null)}
      className="mx-2 rounded-panel border border-line bg-canvas/40 p-0.5"
    >
      {rows.map((pr, index) => {
        const parent = pr === base ? undefined : targets.get(prKey(pr))?.[0];
        return renderRow(pr, {
          lines: graph[index].map((line, i) => (
            <Connector
              key={i}
              line={line}
              active={
                line === outgoing ||
                (index > source &&
                  line.target === highlighted &&
                  line.lane === outgoing?.lane &&
                  (line.part === "through" || line.part === "end"))
              }
            />
          )),
          highlighted: highlighted === pr,
          joinedEdge:
            joined && index === source
              ? "bottom"
              : joined && pr === highlighted
                ? "top"
                : undefined,
          onHover: () => setHovered(parent ? prKey(pr) : null),
          onTarget: parent && (() => pick(prKey(parent))),
          disclosure: pr === base && (
            <button
              type="button"
              tabIndex={-1}
              aria-expanded={expanded}
              aria-label={`${expanded ? "Collapse" : "Expand"} stack of ${members.length} PRs based on ${prKey(base)}`}
              title={expanded ? "Collapse stack (←)" : "Expand stack (→)"}
              onClick={(event) => {
                event.stopPropagation();
                toggle();
              }}
              className="group ml-auto inline-flex h-5 shrink-0 items-center gap-1 rounded-sm bg-fg/5 px-1 font-medium text-fg-body hover:bg-line hover:text-fg"
            >
              <ChevronRight
                aria-hidden
                className="size-3 group-aria-expanded:rotate-90 motion-safe:transition-transform"
              />
              {expanded ? (
                "Base"
              ) : (
                <>
                  <Layers aria-hidden className="size-3" />
                  <span className="font-mono tabular-nums">
                    {members.length}
                  </span>{" "}
                  PRs
                </>
              )}
            </button>
          ),
          summary: !expanded && (
            <StackSummary
              members={members.map(
                (member) => liveRows.get(prKey(member)) ?? member,
              )}
            />
          ),
        });
      })}
    </div>
  );
}

function StackSummary({ members }: { members: DeckPR[] }) {
  const failures = members.filter(failing).length;
  const changes = members.filter(
    (pr) => pr.reviewState === "changes_requested",
  ).length;
  const running = members.filter(pending).length;
  if (!failures && !changes && !running) return null;
  return (
    <span
      aria-label="Stack status"
      className="mt-1.5 flex flex-wrap gap-x-2 text-meta text-fg-muted tabular-nums"
    >
      {failures > 0 && <span className="text-danger">{failures} failing</span>}
      {changes > 0 && (
        <span className="text-fg-body">{changes} with changes requested</span>
      )}
      {running > 0 && <span>{running} pending</span>}
    </span>
  );
}

type Line = {
  target: DeckPR;
  lane: number;
  part: "start" | "through" | "end" | "join";
};

// Adjacent links run between icons. Longer links share a rail per parent.
// Keep two outer rails free of crossings, falling back to labels at greater depth.
function connectors(rows: DeckPR[], targets: Map<string, DeckPR[]>) {
  const lines = rows.map(() => [] as Line[]);
  const positions = new Map(rows.map((pr, i) => [pr, i]));
  const rails = [-1, -1];
  for (let i = 0; i < rows.length - 1; i++) {
    const target = targets.get(prKey(rows[i]))?.[0];
    if (!target) continue;
    const end = positions.get(target);
    if (end === undefined || end <= i) continue;
    let lane = 0;
    if (end > i + 1) {
      const shared = rails.indexOf(end);
      if (shared !== -1) {
        lines[i].push({ target, lane: shared + 1, part: "join" });
        continue;
      }
      const free = rails.findIndex((last) => last <= i);
      if (free === -1) continue;
      rails[free] = end;
      lane = free + 1;
    }
    lines[i].push({ target, lane, part: "start" });
    for (let j = i + 1; j < end; j++)
      lines[j].push({ target, lane, part: "through" });
    lines[end].push({ target, lane, part: "end" });
  }
  return lines;
}

function Connector({
  line: { lane, part },
  active,
}: {
  line: Line;
  active: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "pointer-events-none absolute motion-safe:transition-colors",
        active ? "border-accent" : "border-line-strong",
        lane === 0 ? "left-8.5" : lane === 1 ? "left-2 w-4.5" : "left-4 w-2.5",
        part === "start" &&
          (lane === 0
            ? "top-7 bottom-0 border-l"
            : "top-4.5 bottom-0 rounded-tl-md border-t border-l"),
        part === "end" &&
          (lane === 0
            ? "top-0 h-2.5 border-l"
            : "top-0 h-4.75 rounded-bl-md border-b border-l"),
        part === "through" && "inset-y-0 border-l",
        part === "join" && "top-4.5 border-t",
      )}
    />
  );
}
