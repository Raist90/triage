import type { ReactNode } from "react";
import { prKey, type DeckBucketID, type DeckPR } from "./deck";

export type DeckRowEntry = {
  pr: DeckPR;
  bucket: DeckBucketID;
  useDraftRow?: boolean;
  className?: string;
  accessory?: ReactNode;
  onOpen?: () => void;
  onExpand?: () => void;
  onCollapse?: () => void;
};

export type DeckEntry = {
  key: string;
  rows: DeckRowEntry[];
  render?: (renderRow: (row: DeckRowEntry) => ReactNode) => ReactNode;
};

export const optionID = (key: string) =>
  `pr-option-${key.replace(/[^A-Za-z0-9_-]+/g, "-")}`;

export function standaloneEntry(pr: DeckPR, bucket: DeckBucketID): DeckEntry {
  return {
    key: prKey(pr),
    rows: [{ pr, bucket, useDraftRow: bucket === "drafts" }],
  };
}
