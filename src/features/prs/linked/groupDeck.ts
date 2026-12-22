import { prKey, type Deck } from "../deck";
import { linkedComponents, type DeckGroup } from "./prLinks";

type LinkedDeckItem =
  | Deck["buckets"][number]["items"][number]
  | { kind: "group"; group: DeckGroup };

export function groupDeck(deck: Deck): Deck<LinkedDeckItem> {
  const prs = deck.buckets.flatMap((bucket) =>
    bucket.items.map(({ pr }) => pr),
  );
  const groupOf = new Map<string, DeckGroup>();
  for (const group of linkedComponents(prs)) {
    for (const member of group.members) groupOf.set(prKey(member), group);
  }

  // The first member in Deck order determines the group's bucket and position.
  const placed = new Set<string>();
  return {
    buckets: deck.buckets.flatMap((bucket) => {
      let count = 0;
      const items = bucket.items.flatMap<LinkedDeckItem>((item) => {
        const group = groupOf.get(prKey(item.pr));
        if (!group) {
          count += 1;
          return [item];
        }
        if (placed.has(group.key)) return [];
        placed.add(group.key);
        count += group.members.length;
        return [{ kind: "group", group }];
      });
      return items.length ? [{ ...bucket, items, count }] : [];
    }),
  };
}
