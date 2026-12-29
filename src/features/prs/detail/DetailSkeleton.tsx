export function DetailSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="min-h-0 overflow-hidden px-(--detail-inset)"
    >
      <div className="my-2 h-8 w-40 rounded-md bg-surface" />
      <div className="mx-auto max-w-180 pt-7">
        <div className="h-8 w-2/3 rounded-sm bg-surface" />
        <div className="mt-2 h-4 w-1/3 rounded-sm bg-surface" />
        <div className="mt-6 h-10 w-24 content-center">
          <div className="h-4 rounded-sm bg-surface" />
        </div>
        <div className="space-y-3 reading-panel p-5">
          <div className="h-3 rounded-sm bg-raised" />
          <div className="h-3 w-2/3 rounded-sm bg-raised" />
          <div className="h-3 w-1/2 rounded-sm bg-raised" />
        </div>
      </div>
    </div>
  );
}
