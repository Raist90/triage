import { useSyncExternalStore } from "react";

const key = "triage.semanticDiff";
const listeners = new Set<() => void>();

export function readSemanticDiff(): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

export function writeSemanticDiff(enabled: boolean): void {
  localStorage.setItem(key, String(enabled));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSemanticDiff(): boolean {
  return useSyncExternalStore(subscribe, readSemanticDiff);
}
