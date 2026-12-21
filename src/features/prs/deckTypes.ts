import type { OwnerSummary, PR } from "../../lib/types";

export type DeckPR = PR & {
  ownerSummary?: OwnerSummary;
};

export type DeckGroup = {
  /** Sorted member keys joined, so identity follows membership. */
  key: string;
  anchor: DeckPR;
  /** Anchor first, then merge order. */
  members: DeckPR[];
  allKeys: Set<string>;
};
