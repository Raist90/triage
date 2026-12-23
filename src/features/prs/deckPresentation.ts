import type { DeckBucketID, DeckPR } from "./deck";

export type DeckRowEntry = {
  pr: DeckPR;
  bucket: DeckBucketID;
  useDraftRow: boolean;
  targets?: DeckPR[];
};

export const optionID = (key: string) =>
  `pr-option-${key.replace(/[^A-Za-z0-9_-]+/g, "-")}`;
