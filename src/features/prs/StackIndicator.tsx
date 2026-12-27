import { Layers } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "../../lib/cx";
import { prKey, type DeckPR } from "./deck";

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
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  function show() {
    setAnchor(trigger.current?.getBoundingClientRect());
    onOpen();
  }
  function focusMember(i: number) {
    panel.current?.querySelectorAll("button")[i]?.focus();
  }
  const above = anchor && anchor.top > window.innerHeight / 2;
  return (
    <span
      className="ml-auto shrink-0"
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={show}
      onMouseLeave={(e) => {
        if (
          !e.currentTarget.contains(document.activeElement) &&
          !panel.current?.contains(document.activeElement)
        )
          onClose();
      }}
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
          trigger.current?.closest<HTMLElement>('[role="grid"]')?.focus();
          onClose();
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
      <button
        type="button"
        ref={trigger}
        tabIndex={-1}
        data-stack-trigger=""
        aria-label={`Stack in this tab, ${index + 1} of ${stack.length}`}
        aria-expanded={open}
        aria-keyshortcuts="ArrowRight"
        onFocus={show}
        onClick={() => {
          show();
          focusMember(index);
        }}
        className="flex h-4 cursor-pointer items-center gap-1 font-mono text-micro text-fg-muted hover:text-fg"
      >
        {stack.length > 5 ? (
          <>
            <Layers size={12} />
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
      </button>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={panel}
            data-stack-preview=""
            role="group"
            aria-label="Stack in this tab"
            className="fixed z-50 w-72 max-w-[95vw] py-1"
            style={{
              left: Math.max(4, anchor.right - 288),
              ...(above
                ? { bottom: window.innerHeight - anchor.top }
                : { top: anchor.bottom }),
            }}
          >
            <div className="max-h-[45vh] overflow-y-auto elevated p-1">
              <div className="px-2 py-1 text-micro text-fg-muted">
                Stack in this tab · base first
              </div>
              {stack.map((p, i) => {
                const failing =
                  p.checkStatus === "failure" || p.checkStatus === "error";
                const status = failing
                  ? "Checks failing"
                  : p.reviewState === "changes_requested"
                    ? "Changes requested"
                    : p.isDraft
                      ? "Draft"
                      : p.reviewState === "approved"
                        ? "Approved"
                        : "";
                return (
                  <button
                    key={prKey(p)}
                    type="button"
                    tabIndex={-1}
                    aria-current={i === index ? "true" : undefined}
                    className={cx(
                      "flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-ui hover:bg-surface",
                      i === index ? "bg-accent/10 text-accent" : "text-fg-body",
                    )}
                    title={p.title}
                    onClick={() => {
                      onClose();
                      onPick(p);
                    }}
                  >
                    <span className="font-mono text-micro">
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
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
