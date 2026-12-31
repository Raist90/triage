import { prListQueryKey, prListQueryPrefix } from "../prListState";
import { useQueryClient } from "@tanstack/react-query";
import { ParagraphSkeleton, Skeleton } from "../../../components/Skeleton";
import type { PRListResponse } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import { OverviewHeading } from "./Overview";

export function DetailSkeleton({
  repo,
  number,
  visible,
  barOpen,
}: {
  repo: string;
  number: number;
  visible: boolean;
  barOpen: boolean;
}) {
  const client = useQueryClient();
  const active = useUIStore((state) => state.activeTabID);
  const list = active
    ? client.getQueryData<PRListResponse>(prListQueryKey(active))
    : client.getQueriesData<PRListResponse>({
        queryKey: prListQueryPrefix,
        type: "active",
      })[0]?.[1];
  const known = list?.prs.find(
    (pr) => pr.repo === repo && pr.number === number,
  );
  return (
    <div aria-busy className="flex min-h-0 flex-1 overflow-hidden">
      <div className="min-w-0 flex-1">
        <div className="flex h-11.5 items-center gap-2 px-(--detail-inset)">
          {visible && (
            <div className="skeleton flex w-full items-center gap-1">
              <Skeleton className="h-8 w-22" />
              <Skeleton secondary className="h-8 w-14" />
              <Skeleton secondary className="ml-auto h-3 w-1/4" />
            </div>
          )}
        </div>
        <div className="mx-auto flex w-full max-w-180 flex-col gap-6 px-(--detail-inset) pt-7 wrap-anywhere max-[541px]:gap-4 max-[541px]:pt-4.5">
          {known ? (
            <OverviewHeading
              title={known.title}
              author={known.author}
              createdAt={known.createdAt}
            />
          ) : (
            visible && (
              <div className="skeleton">
                <Skeleton className="my-1 h-6 w-4/5" />
                <Skeleton secondary className="mt-3 h-3 w-1/3" />
              </div>
            )
          )}
          {visible &&
            ["w-22", "w-16"].map((width) => (
              <div key={width} aria-hidden>
                <div className="skeleton flex h-10 items-center">
                  <Skeleton className={`h-3 ${width}`} />
                </div>
                <div className="reading-panel p-5 max-[541px]:p-3">
                  <ParagraphSkeleton />
                </div>
              </div>
            ))}
        </div>
      </div>
      {barOpen && (
        <div
          aria-hidden
          className="mt-1 mr-2.5 hidden w-[clamp(286px,23vw,350px)] shrink-0 self-start wide:block"
        >
          {visible && (
            <div className="space-y-5 rounded-xl border border-line/75 bg-raised p-4">
              <Skeleton className="h-7 w-full" />
              <Skeleton className="h-3 w-16" />
              <ParagraphSkeleton />
              <Skeleton className="h-3 w-24" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
