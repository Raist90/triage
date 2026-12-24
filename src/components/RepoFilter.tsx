import { FolderGit, Inbox, Search } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { Repo } from "../lib/types";
import { cx } from "../lib/cx";

type RepoFilterProps = {
  repos: Repo[];
  selectedRepo: string | null;
  onSelect: (repo: string | null) => void;
  onClose?: () => void;
};

/**
 * Roving-focus repo list with a filter field. `null` is the synthetic
 * "All repos" entry.
 *
 * `j`/`k` (or arrows) move the cursor and focus, `Enter` commits the selection,
 * `Esc` clears back to "All repos" and closes the picker. While the search
 * field has focus, letters type into the query; arrows and Enter select.
 */
export function RepoFilter({
  repos,
  selectedRepo,
  onSelect,
  onClose,
}: RepoFilterProps) {
  const [query, setQuery] = useState("");
  const allOptions: (string | null)[] = useMemo(
    () => [null, ...repos.map((repo) => `${repo.owner}/${repo.name}`)],
    [repos],
  );
  const needle = query.trim().toLowerCase();
  const options = useMemo(
    () =>
      needle === ""
        ? allOptions
        : allOptions.filter((option) =>
            (option ?? "All repos").toLowerCase().includes(needle),
          ),
    [allOptions, needle],
  );

  const selectedIndex = options.indexOf(selectedRepo);
  const [cursorOverride, setCursorOverride] = useState<number | null>(null);
  const lastIndex = Math.max(options.length - 1, 0);
  const cursor = Math.min(
    cursorOverride ?? Math.max(selectedIndex, 0),
    lastIndex,
  );
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function focusOption(index: number, preventScroll = false) {
    itemRefs.current[index]?.focus({ preventScroll });
  }

  function move(index: number) {
    const next = Math.min(Math.max(index, 0), lastIndex);
    setCursorOverride(next);
    focusOption(next);
  }

  function commit(index: number) {
    setCursorOverride(index);
    onSelect(options[index] ?? null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const inInput = event.target instanceof HTMLInputElement;
    switch (event.key) {
      case "j":
      case "ArrowDown":
        if (event.key === "j" && inInput) return;
        event.preventDefault();
        move(cursor + 1);
        break;
      case "k":
      case "ArrowUp":
        if (event.key === "k" && inInput) return;
        event.preventDefault();
        move(cursor - 1);
        break;
      case "Enter":
        if (options.length === 0) return;
        event.preventDefault();
        commit(cursor);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
        break;
      default:
        break;
    }
  }

  return (
    <div>
      <label className="relative mb-1 block">
        <Search
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-fg-faint"
          aria-hidden
        />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCursorOverride(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              focusOption(cursor);
            }
          }}
          placeholder="Find a repository"
          aria-label="Find a repository"
          className="h-7 w-full rounded-sm border border-line bg-surface pr-2 pl-7 text-meta text-fg placeholder:text-fg-faint focus:border-line-strong focus:outline-none"
        />
      </label>
      <div
        role="listbox"
        aria-label="Repositories"
        onKeyDown={handleKeyDown}
        className="flex max-h-72 flex-col gap-0.5 overflow-y-auto"
      >
        {options.map((option, index) => {
          const isSelected = option === selectedRepo;
          const label = option ?? "All repos";
          const Icon = option === null ? Inbox : FolderGit;
          return (
            <button
              key={option ?? "all"}
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              type="button"
              role="option"
              aria-selected={isSelected}
              tabIndex={index === cursor ? 0 : -1}
              onMouseDown={(event) => event.preventDefault()}
              onFocus={() => setCursorOverride(index)}
              onClick={() => {
                commit(index);
                // Pointer focus must not scroll a partially hidden row into
                // view: the list would jump under the cursor.
                focusOption(index, true);
              }}
              className={cx(
                "relative flex h-7 w-full items-center gap-2 overflow-hidden rounded-sm px-2 text-left text-ui transition-colors outline-none",
                isSelected
                  ? "bg-surface text-fg before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent"
                  : "text-fg-muted hover:bg-surface/60 hover:text-fg",
              )}
            >
              <Icon
                className={cx(
                  "relative size-3.5 shrink-0",
                  isSelected ? "text-accent" : "text-fg-faint",
                )}
                aria-hidden
              />
              <span className="relative truncate">{label}</span>
            </button>
          );
        })}
      </div>
      {options.length === 0 || repos.length === 0 ? (
        <p className="px-2 pt-2 text-meta text-fg-faint">
          {repos.length === 0 ? "No repos configured." : "No repos match."}
        </p>
      ) : null}
    </div>
  );
}
