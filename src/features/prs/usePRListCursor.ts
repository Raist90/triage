import { useCallback, useState, type KeyboardEvent } from "react";
import { listNavigationIndex } from "./listNavigation";

type UsePRListCursorOptions = {
  /** Rendered row keys in cursor order: every expanded bucket's rows. */
  keys: string[];
  /** Key of the open PR, or null. */
  selectedKey: string | null;
  /** Stable DOM id for one row key, used to scroll it into view. */
  optionID: (key: string) => string;
  onOpen: (key: string) => void;
  onDismiss: () => void;
};

/**
 * Keyed keyboard cursor for the deck. The cursor is independent of selection:
 * Arrow keys only move it, Enter opens. Keys make the cursor survive a refetch even
 * when rows are inserted or removed above it.
 */
export function usePRListCursor({
  keys,
  selectedKey,
  optionID,
  onOpen,
  onDismiss,
}: UsePRListCursorOptions) {
  const [state, setState] = useState<{ key: string | null; index: number }>({
    key: null,
    index: 0,
  });
  // Resolve the cursor against the current rows. If its row disappeared, clamp
  // the old index to the last row (so a list that shrank past it lands on the
  // row nearest the old position), then fall back to the first row.
  let cursorKey: string | null = state.key;
  if (keys.length === 0) {
    cursorKey = null;
  } else if (cursorKey === null) {
    const selectedIndex = selectedKey ? keys.indexOf(selectedKey) : -1;
    cursorKey = selectedIndex >= 0 ? keys[selectedIndex] : keys[0];
  } else if (!keys.includes(cursorKey)) {
    cursorKey = keys[Math.min(state.index, keys.length - 1)] ?? keys[0] ?? null;
  }
  const cursorIndex = cursorKey ? keys.indexOf(cursorKey) : -1;

  const moveTo = useCallback(
    (key: string) => {
      const index = keys.indexOf(key);
      if (index < 0) return;
      setState({ key, index });
    },
    [keys],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      // A control inside the grid (bucket head) owns its keys.
      if (event.target !== event.currentTarget) return;

      const next = listNavigationIndex(event.key, cursorIndex, keys.length);
      if (next !== null) {
        event.preventDefault();
        const key = keys[next];
        moveTo(key);
        document
          .getElementById(optionID(key))
          ?.scrollIntoView({ block: "nearest" });
        return;
      }

      switch (event.key) {
        case "Enter":
          if (!cursorKey) return;
          event.preventDefault();
          onOpen(cursorKey);
          break;
        case "Escape":
          event.preventDefault();
          onDismiss();
          break;
        default:
          break;
      }
    },
    [cursorIndex, cursorKey, keys, moveTo, onDismiss, onOpen, optionID],
  );

  return { cursorKey, handleKeyDown, moveTo };
}
