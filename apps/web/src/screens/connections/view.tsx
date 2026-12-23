// Connections as drawn: the sample and the real screen both come here.
import type { Connections as Data } from "@budget-buddy/api-client";
import { useState, type ReactNode } from "react";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { TextField } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { EmptyState } from "@/components/ui/states";
import { ago } from "@/lib/when";
import { SlotsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import { Content, list, meta, row, stack, type Status } from "../shared";
import { DemoButton } from "./welcome";

export type Bank = Data["banks"][number];
export type Product = "bank" | "investment";

export type ConnectionsProps = Status & {
  data?: Data;
  /** What is under way, and for which bank. */
  busy?: { what: "sync" | "link" | "code" | "end"; id?: string };
  /** Plaid's sign-in is done and may be a bank that is already here. */
  duplicate?: { name: string; message: string };
  /** Plaid's sign-in is done and the server has not heard of it. */
  unsaved?: boolean;
  codeError?: string;
  onUnlock: (code: string) => void;
  onLink: (product: Product) => void;
  onRepair: (bank: Bank) => void;
  onSync: (bank: Bank) => void;
  onDisconnect: (bank: Bank) => void;
  onRemove: (bank: Bank, name: string) => void;
  /** Answers the question about a likely duplicate. */
  onDuplicate: (keep: boolean) => void;
  onSaveAgain: () => void;
  /** Gives up a sign-in left open elsewhere. */
  onStartOver: () => void;
  onLeaveDemo: () => void;
  /** Where Venmo's emails are connected. */
  mail?: ReactNode;
};

const TONES: Record<string, "over" | "warn" | "good" | "neutral"> = {
  signInAgain: "over",
  consentExpired: "over",
  error: "over",
  unresolved: "over",
  consentEnding: "warn",
  upToDate: "good",
};

function Slots({ data }: { data: Data }) {
  const { used, limit } = data;
  return (
    <div data-slot="slots">
      <h2 className="text-figure">
        Banks used:{" "}
        <span className="tabular">
          {used} of {limit}
        </span>
        , for life
      </h2>
      <div className="my-4 flex gap-1" aria-hidden="true">
        {Array.from({ length: limit }, (_, i) => (
          <span
            key={i}
            data-mark={i < used ? "fill" : "track"}
            className={
              "h-2 flex-1 rounded-full " + (i < used ? "bg-ink-2" : "bg-line")
            }
          />
        ))}
      </div>
      <p className={meta}>
        Plaid’s trial gives you {limit} bank sign-ins, ever. Each new one uses a
        slot for good, and removing a bank doesn’t give it back. Repairing a
        bank is free.
      </p>
      {data.environment === "sandbox" && (
        <p className={meta + " mt-2"}>
          PLAID_ENV is set to sandbox, so these are practice banks. They don’t
          use slots.
        </p>
      )}
    </div>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <code
    tabIndex={0}
    className="block overflow-x-auto rounded-control bg-sunken p-3 text-small whitespace-pre"
  >
    {children}
  </code>
);

/** Exactly which settings are missing, and where each one comes from. */
function Setup() {
  const steps: ReactNode[] = [
    <>
      Sign in to{" "}
      <a
        href="https://dashboard.plaid.com/developers/keys"
        target="_blank"
        rel="noreferrer"
        className="font-medium underline underline-offset-4"
      >
        dashboard.plaid.com
      </a>{" "}
      and open Developers, then Keys. A free trial account is enough.
    </>,
    <>
      Put your client ID and production secret in the <b>.env</b> file beside
      docker-compose.yml:
      <span className="mt-2 block">
        <Code>{"PLAID_ENV=production\nPLAID_CLIENT_ID=…\nPLAID_SECRET=…"}</Code>
      </span>
    </>,
    <>
      Start Budget Buddy again:
      <span className="mt-2 block">
        <Code>docker compose up -d</Code>
      </span>
    </>,
  ];
  return (
    <ol className="grid gap-4" data-slot="setup">
      {steps.map((step, index) => (
        <li key={index} className="flex items-start gap-3">
          <span className="tabular flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-wash font-display font-semibold text-accent-ink">
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 pt-0.5">{step}</div>
        </li>
      ))}
    </ol>
  );
}

function Unlock(p: ConnectionsProps) {
  const [code, setCode] = useState("");
  return (
    <form
      className={stack}
      onSubmit={(event) => {
        event.preventDefault();
        p.onUnlock(code);
      }}
    >
      <p>
        First, save your encryption key. Without it a restored backup can’t
        reach your banks, and linking them again uses new slots.
      </p>
      <p>Run this where Budget Buddy runs, in a terminal only you can see:</p>
      <Code>docker compose exec app node apps/server/src/index.ts key</Code>
      <p>
        Keep the first line in a password manager, apart from your backups. Then
        type the check code from the second line.
      </p>
      <TextField
        label="Check code"
        autoComplete="off"
        value={code}
        error={p.codeError}
        onChange={(e) => setCode(e.target.value)}
        hint="Only the code. Never type the key itself here."
      />
      <Button
        type="submit"
        variant="primary"
        disabled={!code.trim() || p.busy?.what === "code"}
      >
        I’ve saved my key
      </Button>
    </form>
  );
}

function LinkSheet(p: ConnectionsProps & { data: Data }) {
  const [product, setProduct] = useState<Product>("bank");
  const { data, busy } = p;
  if (p.duplicate)
    return (
      <div className={stack} role="alert">
        <p>{p.duplicate.message}</p>
        <Button disabled={!!busy} onClick={() => p.onDuplicate(false)}>
          Stop here
        </Button>
        <Button disabled={!!busy} onClick={() => p.onDuplicate(true)}>
          Add it as a second connection
        </Button>
      </div>
    );
  const repairable = data.banks.filter((bank) => bank.status !== "unused");
  const full = data.environment !== "sandbox" && data.used >= data.limit;
  return (
    <div className={stack}>
      <Slots data={data} />
      {data.setup === "missing" ? (
        <Setup />
      ) : data.setup === "locked" ? (
        <Unlock {...p} />
      ) : (
        <>
          {repairable.length > 0 && (
            <div>
              <h3 className="text-heading">Already here?</h3>
              <p className={meta}>
                A bank that stopped working, or is missing an account, can be
                repaired without using a slot.
              </p>
              <ul className="mt-2 divide-y divide-line">
                {repairable.map((bank) => (
                  <li key={bank.id} className={row + " min-h-14 flex-nowrap"}>
                    <span className="min-w-0 truncate">{bank.name}</span>
                    <Button
                      size="sm"
                      disabled={!!busy}
                      aria-label={`Repair ${bank.name}`}
                      onClick={() => p.onRepair(bank)}
                    >
                      Repair
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {full ? (
            <p role="status">
              All {data.limit} sign-ins are used. You can still repair the banks
              you have.
            </p>
          ) : (
            <>
              <div>
                <h3 className="mb-2 text-heading">Something new</h3>
                <SegmentedControl
                  label="What to connect"
                  value={product}
                  onChange={setProduct}
                  options={[
                    { value: "bank", label: "Bank or card" },
                    { value: "investment", label: "Investments" },
                  ]}
                  className="flex w-full"
                />
                <p className={meta + " mt-2"}>
                  One sign-in brings in every account you have there. Choose
                  Investments only for a place that has no bank accounts.
                </p>
              </div>
              <p>
                Plaid opens next, and you sign in to your bank there. The slot
                is used as soon as you finish, even if you then stop.
              </p>
              <Button
                variant="primary"
                disabled={!!busy}
                onClick={() => p.onLink(product)}
              >
                {busy?.what === "link" ? "Opening Plaid…" : "Continue to Plaid"}
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}

function ManageSheet({
  bank,
  onDisconnect,
  onRemove,
  busy,
}: {
  bank: Bank;
  busy: boolean;
  onDisconnect: () => void;
  onRemove: (name: string) => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [name, setName] = useState("");
  const syncing = !["disconnected", "unresolved", "unused"].includes(
    bank.status,
  );
  return (
    <div className={stack}>
      {bank.message && <p>{bank.message}</p>}
      {bank.accounts.length > 0 && (
        <p className={meta}>{bank.accounts.join(", ")}</p>
      )}
      {syncing && (
        <section className="grid gap-3">
          <h3 className="text-heading">Disconnect</h3>
          <p>
            Budget Buddy stops asking this bank for news. Your accounts and
            their history stay. You can start again with a repair, which is
            free.
          </p>
          <Button disabled={busy} onClick={onDisconnect}>
            Disconnect
          </Button>
        </section>
      )}
      <section className="grid gap-3 border-t border-line pt-4">
        <h3 className="text-heading">Remove for good</h3>
        <p>
          Ends this connection at Plaid. Your history stays, but it can’t be
          repaired afterwards, and its slot isn’t returned.
        </p>
        {removing ? (
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onRemove(name);
            }}
          >
            <TextField
              label={`Type ${bank.name} to confirm`}
              autoComplete="off"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              type="submit"
              variant="danger"
              disabled={busy || name.trim() !== bank.name.trim()}
            >
              Remove for good
            </Button>
          </form>
        ) : (
          <Button variant="danger" onClick={() => setRemoving(true)}>
            Remove for good…
          </Button>
        )}
      </section>
    </div>
  );
}

function BankRow({
  bank,
  p,
  onManage,
}: {
  bank: Bank;
  p: ConnectionsProps;
  onManage: () => void;
}) {
  const syncing = p.busy?.what === "sync" && p.busy.id === bank.id;
  const failing = TONES[bank.status] === "over";
  const { action } = bank;
  return (
    <li data-bank={bank.id} className="grid gap-3 py-5">
      <div className={row}>
        <h3 className="min-w-0 text-heading break-words">{bank.name}</h3>
        <Tag tone={TONES[bank.status] ?? "neutral"}>{bank.state}</Tag>
      </div>
      {bank.accounts.length > 0 && (
        <p className={meta}>{bank.accounts.join(" · ")}</p>
      )}
      {failing && bank.message && <p className="text-small">{bank.message}</p>}
      {bank.status === "importing" && (
        <p className="text-small">
          Older transactions are still arriving. This can take a few hours, and
          you can use the app meanwhile.
        </p>
      )}
      <div className={row}>
        <span className={meta}>
          {bank.last ? `Last sync ${ago(bank.last)}` : "Not synced yet"}
        </span>
        <div className="flex gap-1">
          {!p.data?.demo && (
            <Button
              variant="quiet"
              size="sm"
              aria-label={`Manage ${bank.name}`}
              onClick={onManage}
            >
              Manage
            </Button>
          )}
          {action && (
            <Button
              size="sm"
              variant={
                action !== "Sync" && bank.status !== "disconnected"
                  ? "primary"
                  : "secondary"
              }
              aria-label={`${action} ${bank.name}`}
              disabled={!!p.busy}
              onClick={() =>
                action === "Sync" ? p.onSync(bank) : p.onRepair(bank)
              }
            >
              {syncing ? "Syncing…" : action}
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

export function Connections(p: ConnectionsProps) {
  const { data } = p;
  const [sheet, setSheet] = useState<"link" | string>();
  const bank = data?.banks.find((found) => found.id === sheet);
  const close = () => setSheet(undefined);
  const none = data?.banks.length === 0;
  const connect = (
    <Button variant="primary" onClick={() => setSheet("link")}>
      Connect a bank
    </Button>
  );
  /** Plaid's window can't share the page with a sheet that keeps the focus. */
  const away = (act: () => void) => () => {
    close();
    act();
  };
  const notice = (text: string, action: ReactNode) => (
    <div role="alert" className={row + " mb-6 rounded-panel bg-warn-wash p-4"}>
      <p className="min-w-0 flex-1 basis-64">{text}</p>
      {action}
    </div>
  );
  return (
    <>
      <PageHeader
        title="Connections"
        aside="The banks your numbers come from."
        actions={data && !none && !data.demo && connect}
      />
      {p.unsaved
        ? notice(
            "Your bank said yes, but Budget Buddy hasn’t saved it. Keep this page open and try again: the slot is already used.",
            <Button
              variant="primary"
              size="sm"
              disabled={!!p.busy}
              onClick={p.onSaveAgain}
            >
              Try again
            </Button>,
          )
        : data?.session &&
          !p.busy &&
          !p.duplicate &&
          notice(
            "A bank sign-in was left open. Start over if it isn’t open in another window.",
            <Button size="sm" onClick={p.onStartOver}>
              Start over
            </Button>,
          )}
      <Content {...p} empty="">
        {data && (
          <div className="grid items-start gap-8 lg:grid-cols-[2fr_1fr]">
            {data.demo ? (
              <div className={stack + " lg:order-last"}>
                <h2 className="text-figure">This bank is made up</h2>
                <p className={meta}>
                  Your own banks connect after you leave the demo. What you
                  changed here stays here.
                </p>
                <Button
                  className="justify-self-start"
                  disabled={!!p.busy}
                  onClick={p.onLeaveDemo}
                >
                  Leave the demo
                </Button>
              </div>
            ) : (
              <div className="lg:order-last">
                <Slots data={data} />
              </div>
            )}
            {none ? (
              <Panel className="p-4 md:p-6">
                <EmptyState
                  art={<SlotsArt />}
                  title={
                    data.setup === "missing"
                      ? "Two ways to start"
                      : "Your ledger starts here"
                  }
                  className="px-0 pt-6 pb-2"
                  actions={
                    <>
                      {data.setup !== "missing" && connect}
                      <DemoButton />
                    </>
                  }
                >
                  Look around a made-up household, or bring in your own
                  accounts. Demo data is kept apart, and one click leaves it.
                </EmptyState>
                {data.setup === "missing" && (
                  <Section
                    title="Connect your own bank"
                    className="mx-auto mt-8 max-w-lg border-t border-line pt-6"
                  >
                    <p className="mb-4">
                      Budget Buddy reaches banks through Plaid, with your own
                      keys. They aren’t set yet.
                    </p>
                    <Setup />
                  </Section>
                )}
              </Panel>
            ) : (
              <div className="grid min-w-0 gap-8">
                <Section title={data.demo ? "Demo bank" : "Your banks"}>
                  <Panel>
                    <ul className={list}>
                      {data.banks.map((found) => (
                        <BankRow
                          key={found.id}
                          bank={found}
                          p={p}
                          onManage={() => setSheet(found.id)}
                        />
                      ))}
                    </ul>
                  </Panel>
                </Section>
                {p.mail}
              </div>
            )}
          </div>
        )}
      </Content>
      {data && (
        <Drawer
          title={
            p.duplicate
              ? `Already have ${p.duplicate.name}?`
              : (bank?.name ?? "Connect a bank")
          }
          open={!!p.duplicate || sheet === "link" || !!bank}
          onOpenChange={(open) => {
            if (open) return;
            close();
            if (p.duplicate) p.onDuplicate(false);
          }}
        >
          {bank && !p.duplicate ? (
            <ManageSheet
              key={bank.id}
              bank={bank}
              busy={!!p.busy}
              onDisconnect={away(() => p.onDisconnect(bank))}
              onRemove={(name) => away(() => p.onRemove(bank, name))()}
            />
          ) : (
            <LinkSheet
              {...p}
              data={data}
              onLink={(product) => away(() => p.onLink(product))()}
              onRepair={(found) => away(() => p.onRepair(found))()}
              onDuplicate={(keep) => away(() => p.onDuplicate(keep))()}
            />
          )}
        </Drawer>
      )}
    </>
  );
}
