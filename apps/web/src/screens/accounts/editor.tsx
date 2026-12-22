import { useState } from "react";
import { MoneyField, Select, TextField } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { stack, row } from "../shared";
import type { Account } from "./view";
export type AccountChange = {
  action: "Save" | "Hide" | "Show" | "Close" | "Reopen";
  name: string;
  kind?: string;
  value?: number;
  date?: string;
};
export function AccountEditor({
  today,
  account,
  save,
}: {
  today: string;
  account?: Account;
  save: (change: AccountChange) => void;
}) {
  const [name, rename] = useState(account?.name ?? "");
  const [kind, set] = useState(account?.manual ?? "Cash");
  const [value, update] = useState<number | null>(
    account?.balance == null ? null : Math.abs(account.balance),
  );
  const [date, change] = useState(today);
  const manual = !account || account.manual;
  return (
    <div className={stack}>
      <TextField
        label="Account name"
        value={name}
        onChange={(e) => rename(e.target.value)}
      />
      {!account && (
        <Select
          label="Kind"
          options={["Cash", "Car", "Home", "Debt"].map((value) => ({
            value,
            label: value,
          }))}
          value={kind}
          onChange={set}
        />
      )}
      {manual && (
        <>
          <MoneyField
            label={kind === "Debt" ? "Amount owed" : "Value"}
            defaultCents={value ?? undefined}
            onCents={update}
          />
          <TextField
            type="date"
            label="As of"
            value={date}
            onChange={(e) => change(e.target.value)}
          />
        </>
      )}
      <Button
        variant="primary"
        disabled={!name.trim() || (!!manual && (!date || value === null))}
        onClick={() =>
          save({
            action: "Save",
            name,
            ...(manual ? { kind, value: value ?? undefined, date } : {}),
          })
        }
      >
        Save account
      </Button>
      {account && (
        <div className={row}>
          <Button
            onClick={() =>
              save({
                action: account.hidden ? "Show" : "Hide",
                name: account.name,
              })
            }
          >
            {account.hidden ? "Show" : "Hide"} account
          </Button>
          <Button
            onClick={() =>
              save({
                action: account.closed ? "Reopen" : "Close",
                name: account.name,
              })
            }
          >
            {account.closed ? "Reopen" : "Close"} account
          </Button>
        </div>
      )}
    </div>
  );
}
