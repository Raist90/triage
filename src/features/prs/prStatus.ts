import type { PR } from "../../lib/types";

export type PRStatus =
  "merging" | "closing" | "open" | "draft" | "merged" | "closed" | "updated";

export function prStatus(pr: Pick<PR, "state" | "isDraft">): PRStatus {
  if (pr.state === "merging" || pr.state === "closing") return pr.state;
  if (pr.state === "merged") return "merged";
  if (pr.state === "closed") return "closed";
  return pr.isDraft ? "draft" : "open";
}
