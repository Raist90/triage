import type { ReactNode } from "react";
import type { EmptyNotice } from "./diffPane";

/**
 * Placeholder for a files or steps pane whose filters left nothing to render.
 * The action lives inline so the fix is one click away.
 */
export function DiffEmptyNotice({
  kind,
  onClearFileKinds,
  onShowCosmetic,
}: {
  kind: EmptyNotice;
  onClearFileKinds: () => void;
  onShowCosmetic: () => void;
}) {
  switch (kind) {
    case "no-hunks":
      return <Notice>This step has no renderable hunks.</Notice>;
    case "filters":
      return (
        <Notice>
          All files are hidden by filters.{" "}
          <NoticeAction onClick={onClearFileKinds}>Clear filters</NoticeAction>
        </Notice>
      );
    case "cosmetic":
      return (
        <Notice>
          All files are cosmetic-only.{" "}
          <NoticeAction onClick={onShowCosmetic}>Show them</NoticeAction>
        </Notice>
      );
  }
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="border-b border-line p-3 text-meta text-fg-faint">
      {children}
    </p>
  );
}

function NoticeAction({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-fg-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg"
    >
      {children}
    </button>
  );
}
