import { useState } from "react";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { Connections, type Bank } from "./view";

const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const bank = (
  id: string,
  name: string,
  accounts: string[],
  status: string,
  state: string,
  action: Bank["action"],
  last: string | null,
  message: string | null = null,
): Bank => ({
  id,
  name,
  accounts,
  status,
  state,
  action,
  last,
  message,
  environment: "production",
  consentExpiresAt: null,
});

export default function Sample(d: Demo) {
  const [verified, verify] = useState(false);
  const { status, retry } = state(d);
  const broken = d.example === "awkward";
  const empty = status === "empty";
  const say = (title: string) => () => notify(title);
  return (
    <Connections
      status={empty ? "ready" : status}
      retry={retry}
      data={
        status === "loading" || status === "failed"
          ? undefined
          : {
              demo: false,
              used: empty ? 0 : 3,
              limit: 10,
              environment: empty ? null : "production",
              setup: empty
                ? "missing"
                : broken && !verified
                  ? "locked"
                  : "ready",
              session: null,
              banks: empty
                ? []
                : [
                    broken
                      ? bank(
                          "harbor",
                          "Harbor Community and Neighborhood Employees Cooperative Federal Credit Union",
                          ["Joint checking", "Rainy day", "Everyday card"],
                          "signInAgain",
                          "Sign in again",
                          "Repair",
                          minutes(8 * 1440),
                          "Sign in to your bank again: open repair for this connection.",
                        )
                      : bank(
                          "harbor",
                          "Harbor Credit Union",
                          ["Joint checking", "Rainy day", "Everyday card"],
                          "upToDate",
                          "Up to date",
                          "Sync",
                          minutes(8),
                        ),
                    bank(
                      "ridge",
                      "Ridge Bank",
                      ["Travel card"],
                      "consentEnding",
                      "Consent ends in 12 days",
                      "Renew consent",
                      minutes(200),
                    ),
                    bank(
                      "index",
                      "Canopy Investments",
                      ["Retirement", "Index portfolio"],
                      "importing",
                      "Importing history",
                      "Sync",
                      minutes(0),
                    ),
                  ],
            }
      }
      onUnlock={() => verify(true)}
      onLink={say("Sample connection")}
      onRepair={(b) => notify(`Repair ${b.name}`)}
      onSync={(b) => notify(`Sync ${b.name}`)}
      onDisconnect={(b) => notify(`Disconnect ${b.name}`)}
      onRemove={(b) => notify(`Remove ${b.name}`)}
      onDuplicate={say("Sample answer")}
      onSaveAgain={say("Sample retry")}
      onStartOver={say("Sample start")}
      onLeaveDemo={say("Sample demo")}
    />
  );
}
