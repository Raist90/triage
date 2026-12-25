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
      className="flex w-12 shrink-0 flex-col items-center bg-surface pb-2 max-[541px]:w-9"
    >
      <span
        aria-hidden="true"
        className="flex h-11.5 w-8 items-center justify-center text-fg"
      >
        <BrandMark className="size-4.5" />
      </span>

      <div
        role="tablist"
        aria-label="Pull request filters"
        className="flex flex-col gap-1"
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
                "relative flex size-8 items-center justify-center rounded-sm transition-colors",
                active
                  ? "bg-accent/10 text-accent"
                  : "text-fg-faint hover:bg-line hover:text-fg",
              )}
            >
              <Icon className="size-4" aria-hidden />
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
          className="flex size-8 items-center justify-center rounded-sm text-fg-faint transition-colors hover:bg-line hover:text-fg"
        >
          <Settings className="size-4" aria-hidden />
        </button>
      </div>
    </nav>
  );
}
