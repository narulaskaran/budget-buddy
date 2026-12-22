import { Link } from "@tanstack/react-router";
import { Logo } from "@/components/icons";
import { buttonClass } from "@/components/ui/button";

export function NotFound() {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center md:py-20">
      <p
        aria-hidden="true"
        className="tabular flex items-center gap-1 font-serif text-hero font-[420]"
      >
        4<Logo className="size-[0.72em]" />4
      </p>
      <h1
        tabIndex={-1}
        data-route-heading=""
        className="mt-4 font-serif text-title font-medium"
      >
        That page isn’t in the ledger
      </h1>
      <p className="mt-2 max-w-[40ch] text-ink-2">
        The link may be old or mistyped. Your money is where you left it.
      </p>
      <Link to="/" className={buttonClass({ variant: "primary" }) + " mt-6"}>
        Back to Overview
      </Link>
    </div>
  );
}
