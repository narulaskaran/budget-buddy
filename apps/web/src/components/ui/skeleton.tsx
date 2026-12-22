import { cn } from "@/lib/utils";

/** A placeholder with the exact size of what replaces it. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("skeleton block rounded-tag", className)}
    />
  );
}
