import { Inbox } from "lucide-react";
import { StateView } from "../../../components/StateView";
import { Button } from "../../../components/ui";
import type { EmptyNotice } from "./diffPane";

/**
 * Placeholder for a files or steps pane whose filters left nothing to render.
 * The action lives inline so the fix is one click away.
 */
export function DiffEmptyNotice({
  kind,
  onClearFileKinds,
  onShowCosmetic,
  onShowLowFocus,
}: {
  kind: EmptyNotice;
  onClearFileKinds: () => void;
  onShowCosmetic: () => void;
  onShowLowFocus: () => void;
}) {
  switch (kind) {
    case "no-hunks":
      return (
        <StateView
          layout="inline"
          icon={Inbox}
          className="border-b border-line px-6"
          title="This step has no renderable hunks."
        />
      );
    case "filters":
      return (
        <StateView
          layout="inline"
          icon={Inbox}
          className="border-b border-line px-6"
          title="All files are hidden by filters."
          action={
            <Button
              variant="outline"
              onClick={onClearFileKinds}
              className="mt-1"
            >
              Clear filters
            </Button>
          }
        />
      );
    case "cosmetic":
      return (
        <StateView
          layout="inline"
          icon={Inbox}
          className="border-b border-line px-6"
          title="All files are cosmetic-only."
          action={
            <Button variant="outline" onClick={onShowCosmetic} className="mt-1">
              Show them
            </Button>
          }
        />
      );
    case "low-focus":
      return (
        <StateView
          layout="inline"
          icon={Inbox}
          className="border-b border-line px-6"
          title="All files are hidden by the low-focus filter."
          action={
            <Button variant="outline" onClick={onShowLowFocus} className="mt-1">
              Show low-focus files
            </Button>
          }
        />
      );
  }
}
