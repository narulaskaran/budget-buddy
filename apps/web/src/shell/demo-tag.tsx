import { Button } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { useDemoSwitch } from "@/lib/demo";
import { useStatus } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** On every screen while the household is made up, with the way out. */
export function DemoTag({ className }: { className?: string }) {
  const { data } = useStatus();
  const { go, busy } = useDemoSwitch();
  if (data?.dataMode !== "demo") return null;
  return (
    <Popover
      title="Demo data"
      className="w-72"
      trigger={
        <button
          type="button"
          data-demo=""
          className={cn(
            "inline-flex min-h-11 items-center justify-center rounded-control bg-warn-wash px-2.5 text-small font-semibold text-warn hover:brightness-95 md:min-h-8",
            className,
          )}
        >
          Demo
          <span className="max-md:sr-only">&nbsp;data</span>
        </button>
      }
    >
      <p>
        This household is made up. It has its own database, so nothing you do
        here touches your own data.
      </p>
      <Button
        variant="primary"
        className="mt-3 w-full"
        disabled={busy}
        onClick={() => go(false)}
      >
        {busy ? "Leaving…" : "Leave the demo"}
      </Button>
    </Popover>
  );
}
