import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { MoneyField, Select, TextField } from "@/components/ui/field";
import { row, stack } from "../shared";
import type { Account } from "./view";

export type ManualKind = "Cash" | "Car" | "Home" | "Debt";
export type AccountChange = {
  action: "Save" | "Hide" | "Show" | "Close" | "Reopen";
  name: string;
  kind?: ManualKind;
  /** A size; the account's kind says whether it is owed. */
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
  const [kind, set] = useState<ManualKind>("Cash");
  const [value, update] = useState<number | null>(
    account?.balance == null ? null : Math.abs(account.balance),
  );
  const [date, change] = useState(today);
  // A value is saved only if it, or its date, was touched.
  const [touched, touch] = useState(false);
  const manual = !account || !!account.manual;
  const owed = account ? account.debt : kind === "Debt";
  const needsValue = !account || touched;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save({
      action: "Save",
      name: name.trim(),
      ...(manual && needsValue
        ? { kind, value: value ?? undefined, date }
        : {}),
    });
  };
  return (
    <form className={stack} onSubmit={submit}>
      <TextField
        label="Account name"
        value={name}
        onChange={(e) => rename(e.target.value)}
        hint={
          account?.bankName
            ? `The bank calls it ${account.bankName}`
            : undefined
        }
      />
      {!account && (
        <Select
          label="Kind"
          options={(["Cash", "Car", "Home", "Debt"] as const).map((value) => ({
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
            label={owed ? "Amount owed" : "Value"}
            defaultCents={value ?? undefined}
            onCents={(cents) => {
              update(cents);
              touch(true);
            }}
          />
          <TextField
            type="date"
            label="As of"
            value={date}
            onChange={(e) => {
              change(e.target.value);
              touch(true);
            }}
          />
        </>
      )}
      <Button
        type="submit"
        variant="primary"
        disabled={
          !name.trim() || (manual && needsValue && (!date || value === null))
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
    </form>
  );
}
