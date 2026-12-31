import { useEffect, useState } from "react";

const REVEAL_DELAY_MS = 150;
const MIN_VISIBLE_MS = 300;

type Phase = "ready" | "waiting" | "minimum" | "visible";

/** Delay only presentation. Queries, optimistic updates and errors stay live. */
export function useDelayedLoading(
  pending: boolean,
  skip = false,
  identity = "",
) {
  const initial = pending && !skip ? "waiting" : "ready";
  const [key, setKey] = useState(identity);
  const [phase, setPhase] = useState<Phase>(initial);
  if (key !== identity || skip) {
    if (key !== identity) setKey(identity);
    if (phase !== initial) setPhase(initial);
  } else if (pending && phase === "ready") {
    setPhase("waiting");
  } else if (!pending && (phase === "waiting" || phase === "visible")) {
    setPhase("ready");
  }

  useEffect(() => {
    if (phase !== "waiting" && phase !== "minimum") return;
    const reveal = phase === "waiting";
    const timer = window.setTimeout(
      () => setPhase(reveal ? "minimum" : "visible"),
      reveal ? REVEAL_DELAY_MS : MIN_VISIBLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [phase, identity]);

  return {
    busy: phase !== "ready",
    visible: phase === "minimum" || phase === "visible",
  };
}
