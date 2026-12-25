import { useQuery } from "@tanstack/react-query";
import { GitPullRequest } from "lucide-react";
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

  const selectedRepo = useUIStore((state) => state.selectedRepo);
  const selectRepo = useUIStore((state) => state.selectRepo);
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

  let content: ReactNode;
  if (configQuery.isPending) {
    content = <LoadingState label="Loading workspace…" />;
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
        key={`${activeTab.id === "mine" ? "" : (selectedRepo ?? "")}:${activeTab.id}`}
        tabID={activeTab.id}
        tabLabel={activeTab.label}
        repo={activeTab.id === "mine" ? null : selectedRepo}
        repos={configQuery.data.repos}
        onSelectRepo={selectRepo}
      />
    );
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-canvas text-fg">
      {/* Title bar: the window controls and nothing else. Collapses in macOS
          fullscreen, where the OS hides the controls and it is dead space. */}
      {windowFullscreen ? null : (
        <div data-tauri-drag-region className="relative h-10 shrink-0" />
      )}

      {/* The app box: one flat border across the top closes it off from the
          window chrome. */}
      <div
        className={cx(
          "relative flex min-h-0 flex-1",
          !windowFullscreen && "border-t border-line",
        )}
      >
        {detailFullscreen ? null : (
          <div className={prSelection ? "flex max-[541px]:hidden" : "flex"}>
            <Rail
              tabs={tabs}
              activeTabID={activeTab?.id}
              onSelectTab={setActiveTab}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </div>
        )}

        <main className="flex min-w-0 flex-1">
          <section
            aria-hidden={detailFullscreen || undefined}
            className={cx(
              "min-w-0 flex-col bg-surface cockpit:w-[clamp(264px,23vw,344px)] cockpit:shrink-0 cockpit:border-r cockpit:border-line/75",
              detailFullscreen
                ? // Hidden, not unmounted: the list keeps its cursor and scroll
                  // for when fullscreen exits.
                  "hidden"
                : prSelection
                  ? "hidden cockpit:flex"
                  : "flex flex-1 cockpit:flex-none",
            )}
          >
            {/* The list stays mounted so its cursor and scroll survive a detail visit. */}
            <div className="flex h-full min-h-0 flex-1 flex-col">{content}</div>
          </section>

          <section
            className={cx(
              "min-w-0 flex-1 flex-col",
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
      </div>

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
      icon={GitPullRequest}
      title="Pick a pull request"
      description="Read the conversation, scan the diff, or run a review."
      hints={[
        { keys: ["j", "k"], label: "move · open" },
        { keys: ["/"], label: "search" },
      ]}
    />
  );
}
