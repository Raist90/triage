import { Skeleton } from "./Skeleton";

export function LoadingState({ label }: { label: string }) {
  return (
    <div role="status" className="skeleton overflow-hidden px-4">
      <span className="sr-only">{label}</span>
      <div className="flex h-11.5 items-center">
        <Skeleton className="h-4 w-28" />
      </div>
      {["w-24", "w-2/3", "w-1/2", "w-3/5"].map((width) => (
        <div key={width} className="flex h-10 items-center gap-2.5">
          <Skeleton className="size-4" secondary />
          <Skeleton className={`h-3 ${width}`} />
          <Skeleton secondary className="ml-auto h-2 w-4" />
        </div>
      ))}
    </div>
  );
}
