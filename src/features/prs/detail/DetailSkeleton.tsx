import { Skeleton } from "../../../components/Skeleton";

export function DetailSkeleton() {
  return (
    <div aria-hidden="true" className="px-3 py-4">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="mt-3 h-3 w-1/3" />
      <Skeleton className="mt-6 h-3 w-1/2" />
      <Skeleton className="mt-3 h-3 w-2/3" />
      <Skeleton className="mt-3 h-3 w-1/2" />
    </div>
  );
}
