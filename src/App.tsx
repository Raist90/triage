import { useDelayedLoading } from "./lib/useDelayedLoading";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import type { ConnectionState } from "./components/ConnectionStatus";
import { EmptyState } from "./components/EmptyState";
import { ErrorState } from "./components/ErrorState";
import { LoadingState } from "./components/LoadingState";
import { Rail } from "./components/Rail";
import { SettingsDialog, type ConfigStatus } from "./components/SettingsDialog";
import { StateView } from "./components/StateView";
import { cx } from "./lib/cx";
import { describeError, getConfig, getHealth } from "./lib/api";
import { parsePRKey } from "./lib/pr";
import { useWindowFullscreen } from "./lib/useWindowFullscreen";
import { PRDetail } from "./features/prs/PRDetail";
import { PRList } from "./features/prs/PRList";
import { reviewDock, useUIStore } from "./stores/ui";

export function App() {
  const configQuery = useQuery({ queryKey: ["config"], queryFn: getConfig });
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: getHealth });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const windowFullscreen = useWindowFullscreen();

  const activeTabID = useUIStore((state) => state.activeTabID);
  const setActiveTab = useUIStore((state) => state.setActiveTab);
  const selectedPR = useUIStore((state) => state.selectedPR);
  const detailOpen = useUIStore((state) => state.detailOpen);
  const detailFullscreen = useUIStore((state) => state.detailFullscreen);
  const prSelection = detailOpen && selectedPR ? parsePRKey(selectedPR) : null;

  useEffect(() => {
    const media = window.matchMedia(reviewDock);
    function update() {
      const state = useUIStore.getState();
      if (!state.detailFullscreen && !document.getElementById("review-panel"))
        state.setReviewBarOpen(media.matches);
    }
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const tabs = configQuery.data?.tabs ?? [];
  const activeTab = tabs.find((tab) => tab.id === activeTabID) ?? tabs[0];

  const configStatus: ConfigStatus = configQuery.isPending
    ? "loading"
    : configQuery.isError
      ? "error"
      : "ready";

  const connection: ConnectionState = healthQuery.isPending
    ? "connecting"
    : healthQuery.isError
      ? "disconnected"
      : "connected";

  function retryConnection() {
    void configQuery.refetch();
    void healthQuery.refetch();
  }

  const workspace = useDelayedLoading(
    configQuery.isPending,
    configQuery.isError,
  );
  let content: ReactNode;
  if (configQuery.isPending || workspace.busy) {
    content = workspace.visible ? (
      <LoadingState label="Loading workspace…" />
    ) : null;
  } else if (configQuery.isError) {
    content = (
      <ErrorState
        message={describeError(configQuery.error)}
        retrying={configQuery.isFetching}
        onRetry={retryConnection}
      />
    );
  } else if (!activeTab) {
    content = (
      <EmptyState
        title="No tabs configured"
        description="The Triage server returned config without any PR tabs."
      />
    );
  } else if (configQuery.data.repos.length === 0) {
    content = (
      <EmptyState
        title="No repositories configured"
        description={`Add owner/name entries to ${configQuery.data.configPath}, then restart Triage.`}
      />
    );
  } else {
    content = (
      <PRList
        key={activeTab.id}
        tabID={activeTab.id}
        tabLabel={activeTab.label}
        repos={configQuery.data.repos}
      />
    );
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-surface text-fg">
      {/* Title bar: the window controls and nothing else. Collapses in macOS
          fullscreen, where the OS hides the controls and it is dead space. */}
      {windowFullscreen ? null : (
        <div data-tauri-drag-region className="relative h-10 shrink-0" />
      )}

      <main className="relative flex min-h-0 flex-1">
        <div
          className={cx(
            "min-w-0 cockpit:shrink-0",
            detailFullscreen
              ? "hidden"
              : prSelection
                ? "hidden min-[542px]:flex"
                : "flex flex-1 cockpit:flex-none",
          )}
        >
          <Rail
            tabs={tabs}
            activeTabID={activeTab?.id}
            onSelectTab={setActiveTab}
            onOpenSettings={() => setSettingsOpen(true)}
          />
          <section
            aria-hidden={detailFullscreen || undefined}
            className={cx(
              "relative min-w-0 flex-col pl-px cockpit:w-[clamp(264px,23vw,344px)] cockpit:shrink-0",
              detailFullscreen
                ? // Hidden, not unmounted: the list keeps its cursor and scroll
                  // for when fullscreen exits.
                  "hidden"
                : prSelection
                  ? "hidden cockpit:flex"
                  : "flex flex-1 cockpit:flex-none",
            )}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-px bg-line mask-[linear-gradient(to_bottom,transparent,black_22%,black_78%,transparent)]"
            />
            {/* The list stays mounted so its cursor and scroll survive a detail visit. */}
            <div className="flex h-full min-h-0 flex-1 flex-col">{content}</div>
          </section>
        </div>

        <section
          className={cx(
            "min-w-0 flex-1 flex-col border-line/75 bg-canvas",
            windowFullscreen
              ? !detailFullscreen && "cockpit:border-l"
              : "mr-2.5 mb-2.5 overflow-clip rounded-xl border shadow-lg",
            prSelection &&
              !windowFullscreen &&
              !detailFullscreen &&
              "detail-frame",
            // With the queue visible, the traffic lights sit entirely above it.
            !windowFullscreen &&
              (detailFullscreen ? "ml-2.5" : "cockpit:-mt-7.5"),
            prSelection ? "flex" : "hidden cockpit:flex",
          )}
        >
          {prSelection ? (
            <PRDetail repo={prSelection.repo} number={prSelection.number} />
          ) : (
            <DetailPlaceholder />
          )}
        </section>
      </main>

      <SettingsDialog
        open={settingsOpen}
        config={configQuery.data}
        connection={connection}
        configStatus={configStatus}
        onRetryConfig={retryConnection}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

function DetailPlaceholder() {
  return (
    <StateView
      dotGrid
      title="Pick a pull request"
      description="Read the conversation, scan the diff, or run a review."
      hints={[
        { keys: ["↑", "↓"], label: "move" },
        { keys: ["Enter"], label: "open" },
      ]}
    />
  );
}
