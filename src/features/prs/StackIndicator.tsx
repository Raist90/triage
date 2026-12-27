import { Layers } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { checkStatusLabel, reviewStatusLabel } from "../../components/status";
import { DenseButton, MicroLabel, RowButton } from "../../components/ui";
import { cx } from "../../lib/cx";
import { useOverlaySide } from "../../lib/useOverlaySide";
import { prKey, type DeckPR } from "./deck";

const PREVIEW_WIDTH = 288;

export function StackIndicator({
  stack,
  current,
  open,
  onOpen,
  onClose,
  onPick,
}: {
  stack: DeckPR[];
  current: DeckPR;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onPick: (pr: DeckPR) => void;
}) {
  const index = stack.findIndex((p) => prKey(p) === prKey(current));
  const panelID = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  const placement = useOverlaySide({
    anchorRef: trigger,
    panelRef: panel,
    open: open && !!anchor,
    maxHeight: window.innerHeight * 0.45,
    gap: 0,
    margin: 4,
  });

  useLayoutEffect(() => {
    if (!open) return;
    function measure() {
      setAnchor(trigger.current?.getBoundingClientRect());
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !anchor || pendingFocus.current === null) return;
    focusMember(pendingFocus.current);
    pendingFocus.current = null;
  }, [open, anchor]);

  function show() {
    setAnchor(trigger.current?.getBoundingClientRect());
    onOpen();
  }
  function focusGrid() {
    trigger.current?.closest<HTMLElement>('[role="grid"]')?.focus();
  }
  function focusMember(i: number) {
    panel.current?.querySelectorAll("button")[i]?.focus();
  }
  function leave(event: MouseEvent) {
    const next = event.relatedTarget as Node | null;
    const active = document.activeElement;
    if (
      wrap.current?.contains(next) ||
      panel.current?.contains(next) ||
      wrap.current?.contains(active) ||
      panel.current?.contains(active)
    )
      return;
    onClose();
  }
  return (
    <span
      ref={wrap}
      className="ml-auto shrink-0"
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={show}
      onMouseLeave={leave}
      onBlur={(e) => {
        if (
          e.relatedTarget !== trigger.current &&
          !panel.current?.contains(e.relatedTarget)
        )
          onClose();
      }}
      onKeyDown={(e) => {
        const buttons = Array.from(
          panel.current?.querySelectorAll("button") ?? [],
        );
        const i = buttons.indexOf(e.target as HTMLButtonElement);
        if (e.key === "Escape" || e.key === "ArrowLeft") {
          focusGrid();
          onClose();
        } else if (e.key === "Tab" && open) {
          onClose();
          focusGrid();
        } else if (e.key === "Enter" && i >= 0) {
          onClose();
          onPick(stack[i]);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          focusMember(
            i < 0
              ? index
              : (i + (e.key === "ArrowDown" ? 1 : -1) + stack.length) %
                  stack.length,
          );
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <DenseButton
        ref={trigger}
        tabIndex={-1}
        data-stack-trigger=""
        aria-label={`Stack in this tab, ${index + 1} of ${stack.length}`}
        aria-expanded={open}
        aria-controls={open ? panelID : undefined}
        aria-keyshortcuts="ArrowRight"
        onFocus={show}
        onClick={() => {
          pendingFocus.current = index;
          show();
        }}
        className="font-mono tabular-nums"
      >
        {stack.length > 5 ? (
          <>
            <Layers className="size-3" aria-hidden />
            {index + 1}/{stack.length}
          </>
        ) : (
          <span aria-hidden="true" className="flex items-center gap-0">
            {stack.map((p, i) => (
              <span key={prKey(p)} className="flex items-center">
                {i > 0 && <span className="h-px w-1.5 bg-fg-faint" />}
                <span
                  className={cx(
                    "size-1.5 rounded-full border",
                    i === index && "bg-current",
                  )}
                />
              </span>
            ))}
          </span>
        )}
      </DenseButton>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={panel}
            id={panelID}
            data-stack-preview=""
            role="group"
            aria-label="Stack in this tab"
            onMouseLeave={leave}
            className="fixed z-50 py-1"
            style={{
              width: PREVIEW_WIDTH,
              maxWidth: "95vw",
              left: Math.min(
                Math.max(4, anchor.right - PREVIEW_WIDTH),
                Math.max(4, window.innerWidth - PREVIEW_WIDTH - 4),
              ),
              ...(placement.side === "up"
                ? { bottom: window.innerHeight - anchor.top }
                : { top: anchor.bottom }),
            }}
          >
            <div
              className="overflow-y-auto elevated p-1"
              style={{ maxHeight: placement.maxHeight }}
            >
              <MicroLabel>Stack in this tab · base first</MicroLabel>
              {stack.map((p, i) => {
                const failing =
                  p.checkStatus === "failure" || p.checkStatus === "error";
                const status = failing
                  ? checkStatusLabel(p.checkStatus)
                  : p.reviewState === "changes_requested"
                    ? reviewStatusLabel(p.reviewState)
                    : p.isDraft
                      ? "Draft"
                      : reviewStatusLabel(p.reviewState);
                return (
                  <RowButton
                    key={prKey(p)}
                    tabIndex={-1}
                    selected={i === index}
                    aria-current={i === index ? "true" : undefined}
                    title={p.title}
                    onClick={() => {
                      onClose();
                      onPick(p);
                    }}
                  >
                    <span className="font-mono text-micro tabular-nums">
                      {p.repo === current.repo ? "#" + p.number : prKey(p)}
                    </span>
                    <span className="min-w-0 truncate">{p.title}</span>
                    {status && (
                      <span
                        className={cx(
                          "ml-auto shrink-0 text-micro",
                          failing ? "text-danger" : "text-fg-muted",
                        )}
                      >
                        {status}
                      </span>
                    )}
                  </RowButton>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
