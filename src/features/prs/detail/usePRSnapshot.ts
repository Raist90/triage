import { useCallback, useState } from "react";
import type { PR, PRDetailResponse } from "../../../lib/types";
import { hasPRChanges } from "../prUpdates";

type SnapshotState = {
  /** Last detail answer observed, even when it was held back. */
  seen: PRDetailResponse | undefined;
  /** Older snapshot kept on screen while a remote change waits for Refresh. */
  held: PRDetailResponse | undefined;
  /** Last acceptance token applied, so Refresh releases the held snapshot. */
  accepted: number;
  /** Patch of the last local action, to adopt its confirming detail answer. */
  localPatch: Partial<PR> | null;
  /** Increments whenever the Updated flag must be cleared. */
  clearToken: number;
};

type RemoteUpdate = {
  latest: PRDetailResponse | undefined;
  accepted: number;
};

type LocalActionSettled = {
  patch: Partial<PR>;
};

function matchesPatch(pr: PR, patch: Partial<PR>): boolean {
  return (Object.keys(patch) as (keyof PR)[]).every(
    (field) => pr[field] === patch[field],
  );
}

function shouldAdopt(
  next: PRDetailResponse,
  patch: Partial<PR> | null,
): boolean {
  if (next.pr.state === "merged" || next.pr.state === "closed") return true;
  return patch !== null && matchesPatch(next.pr, patch);
}

function applyRemoteUpdate(
  state: SnapshotState,
  update: RemoteUpdate,
): SnapshotState {
  const acceptedChanged = update.accepted !== state.accepted;
  let next = acceptedChanged
    ? {
        ...state,
        accepted: update.accepted,
        held: undefined,
        localPatch: null,
        clearToken: state.clearToken + 1,
      }
    : state;
  if (update.latest === state.seen) return next;
  next = { ...next, seen: update.latest };
  if (!update.latest || acceptedChanged) return next;

  const previous = state.held ?? state.seen;
  if (!previous) return next;
  if (shouldAdopt(update.latest, state.localPatch)) {
    return {
      ...next,
      localPatch: null,
      held: undefined,
      clearToken: next.clearToken + 1,
    };
  }
  if (hasPRChanges(previous.pr, update.latest.pr) && !next.held) {
    next = { ...next, held: previous };
  }
  return next;
}

function applyLocalActionSettled(
  state: SnapshotState,
  event: LocalActionSettled,
): SnapshotState {
  return { ...state, localPatch: event.patch };
}

/**
 * The detail's snapshot state machine: hold a changed remote answer, adopt it
 * on a matching local settle or an explicit Refresh, and clear Updated once.
 */
export function usePRSnapshot(
  latest: PRDetailResponse | undefined,
  accepted: number,
) {
  const [snapshot, setSnapshot] = useState<SnapshotState>(() => ({
    seen: latest,
    held: undefined,
    accepted,
    localPatch: null,
    clearToken: 0,
  }));

  if (snapshot.seen !== latest || snapshot.accepted !== accepted) {
    setSnapshot((state) => applyRemoteUpdate(state, { latest, accepted }));
  }

  const settleLocalAction = useCallback((patch: Partial<PR>) => {
    setSnapshot((state) => applyLocalActionSettled(state, { patch }));
  }, []);

  return { snapshot, settleLocalAction };
}
