// The two ways in, for a household with nothing in it yet.
import { Link } from "@tanstack/react-router";
import { Button, buttonClass } from "@/components/ui/button";
import { useDemoSwitch } from "@/lib/demo";

export function DemoButton() {
  const { go, busy } = useDemoSwitch();
  return (
    <Button disabled={busy} onClick={() => go(true)}>
      {busy ? "Setting up the household…" : "Look around with demo data"}
    </Button>
  );
}

export const WaysIn = () => (
  <>
    <Link to="/connections" className={buttonClass({ variant: "primary" })}>
      Connect a bank
    </Link>
    <DemoButton />
  </>
);
