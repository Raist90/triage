import {
  Eye,
  Layers,
  List,
  Settings,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { PRTabID, Tab } from "../lib/types";
import { cx } from "../lib/cx";
import { BrandMark } from "./BrandMark";

const TAB_ICON: Record<PRTabID, LucideIcon> = {
  mine: UserRound,
  review: Eye,
  all: Layers,
};

export function Rail({
  tabs,
  activeTabID,
  onSelectTab,
  onOpenSettings,
}: {
  tabs: Tab[];
  activeTabID: PRTabID | undefined;
  onSelectTab: (tabID: PRTabID) => void;
  onOpenSettings: () => void;
}) {
  return (
    <nav
      aria-label="Primary"
      data-tauri-drag-region
      className="flex w-12 shrink-0 flex-col items-center pb-2 max-[541px]:w-9"
    >
      <span
        aria-hidden="true"
        className="mb-2 flex h-11.5 w-8 shrink-0 items-center justify-center text-fg"
      >
        <BrandMark className="size-6" />
      </span>

      <div
        role="tablist"
        aria-label="Pull request filters"
        className="flex flex-col gap-1.5"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabID;
          const Icon = TAB_ICON[tab.id] ?? List;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={tab.label}
              title={tab.label}
              onClick={() => onSelectTab(tab.id)}
              className={cx(
                "flex size-8 items-center justify-center rounded-sm motion-safe:transition-colors motion-safe:duration-100",
                active
                  ? "bg-accent/10 text-accent"
                  : "text-fg-muted hover:bg-raised hover:text-fg",
              )}
            >
              <Icon
                className="size-4.5"
                strokeWidth={active ? 2 : 1.75}
                aria-hidden
              />
            </button>
          );
        })}
      </div>

      <div className="mt-auto">
        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className="flex size-8 items-center justify-center rounded-sm text-fg-muted hover:bg-raised hover:text-fg motion-safe:transition-colors motion-safe:duration-100"
        >
          <Settings className="size-4.5" strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    </nav>
  );
}
