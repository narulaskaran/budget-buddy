import { useState } from "react";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { Connections } from "./view";
export default function Sample(d: Demo) {
  const [demo, set] = useState(false);
  const [verified, verify] = useState(false);
  const first = d.example === "empty" && !demo;
  const broken = d.example === "awkward";
  return (
    <Connections
      {...state(d)}
      status={demo ? "ready" : state(d).status}
      demo={demo}
      onDemo={set}
      used={first ? 0 : 3}
      setup={first ? "missing" : broken && !verified ? "locked" : "ready"}
      duplicate={broken ? "Harbor Credit Union" : undefined}
      onVerify={() => verify(true)}
      onLink={() => notify("Sample connection")}
      onBank={(_, a) => notify(a)}
      banks={
        first
          ? []
          : [
              {
                id: "harbor",
                name: broken
                  ? "Harbor Community and Neighborhood Employees Cooperative Federal Credit Union"
                  : "Harbor Credit Union",
                accounts: ["Joint checking", "Rainy day", "Everyday card"],
                last: broken ? "Mar 4" : "8 minutes ago",
                state: broken ? "Sign in again" : "Up to date",
                action: broken ? "Repair" : "Sync",
              },
              {
                id: "ridge",
                name: "Ridge Bank",
                accounts: ["Travel card"],
                last: "Today, 8:40 am",
                state: "Consent ends in 12 days",
                action: "Renew consent",
              },
              {
                id: "index",
                name: "Canopy Investments",
                accounts: ["Retirement", "Index portfolio"],
                last: "Just now",
                state: "Importing history",
                action: "Sync",
              },
            ]
      }
    />
  );
}
