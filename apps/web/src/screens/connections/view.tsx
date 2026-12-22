import { useState } from "react";
import { PageHeader } from "@/shell/page-header";
import { Panel, Section } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { Drawer } from "@/components/ui/drawer";
import { Tag } from "@/components/tag";
import { Content, type Status, row, list, meta, stack } from "../shared";
type Bank = {
  id: string;
  name: string;
  accounts: string[];
  last: string;
  state: string;
  action: "Repair" | "Sync" | "Renew consent";
};
export type ConnectionsProps = Status & {
  banks: Bank[];
  used: number;
  demo: boolean;
  setup: "missing" | "locked" | "ready";
  duplicate?: string;
  onDemo: (v: boolean) => void;
  onLink: () => void;
  onVerify: (code: string) => void;
  onBank: (
    bank: Bank,
    action: Bank["action"] | "Disconnect" | "Remove",
  ) => void;
};
export function Connections(p: ConnectionsProps) {
  const [sheet, open] = useState<Bank | "link">();
  const [text, set] = useState("");
  const [remove, confirm] = useState(false);
  function show(bank?: Bank | "link") {
    set("");
    confirm(false);
    open(bank);
  }
  const first = p.status === "empty";
  const link = (
    <Button
      variant="primary"
      disabled={p.used >= 10 || p.demo}
      onClick={() => show("link")}
    >
      Connect a bank
    </Button>
  );
  const slots = (
    <div>
      <h2 className="text-figure">
        Banks used · <span className="tabular">{p.used} of 10</span>, for life
      </h2>
      <div className="my-4 flex gap-1" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <span
            key={i}
            data-mark={i < p.used ? "fill" : "track"}
            className={
              "h-2 flex-1 rounded-full " + (i < p.used ? "bg-ink-2" : "bg-line")
            }
          />
        ))}
      </div>
      <p className={meta}>
        Each new connection uses a permanent slot. Repairing a bank keeps its
        slot. Removing one won’t free it.
      </p>
    </div>
  );
  return (
    <>
      <PageHeader
        title={first ? "Welcome to Budget Buddy" : "Connections"}
        actions={!first && link}
      />
      {p.demo && (
        <div className={row + " mb-6 rounded-control bg-accent-wash p-4"}>
          Demo data · kept separate
          <Button size="sm" onClick={() => p.onDemo(false)}>
            Leave demo
          </Button>
        </div>
      )}
      {first ? (
        <div className="mx-auto mt-12 grid max-w-xl gap-8">
          <p className="text-figure-lg">Your ledger starts here.</p>
          <p>
            Explore a sample household, or bring in your own accounts. Demo data
            stays separate and you can leave at any time.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => p.onDemo(true)}>Explore demo data</Button>
            {link}
          </div>
          {slots}
        </div>
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[2fr_1fr]">
          <div className="lg:order-last">{slots}</div>
          <Content {...p} empty="No banks yet">
            <Section title="Your banks">
              <Panel className={list}>
                {p.banks.map((b) => (
                  <div key={b.id} className="grid gap-3 py-5">
                    <div className={row}>
                      <h3 className="line-clamp-2 min-w-0 text-heading break-words">
                        {b.name}
                      </h3>
                      <Tag
                        tone={
                          b.action === "Repair"
                            ? "over"
                            : b.action === "Renew consent"
                              ? "warn"
                              : "neutral"
                        }
                      >
                        {b.state}
                      </Tag>
                    </div>
                    <p className={meta}>{b.accounts.join(" · ")}</p>
                    <div className={row}>
                      <span className={meta}>Last sync · {b.last}</span>
                      <div>
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => show(b)}
                        >
                          Manage
                        </Button>
                        <Button
                          variant={
                            b.action === "Repair" ? "primary" : "secondary"
                          }
                          size="sm"
                          onClick={() => p.onBank(b, b.action)}
                        >
                          {b.action}
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </Panel>
            </Section>
          </Content>
        </div>
      )}
      <Drawer
        title={sheet === "link" ? "Connect a bank" : (sheet?.name ?? "Manage")}
        open={!!sheet}
        onOpenChange={(v) => {
          if (!v) show();
        }}
      >
        <div className={stack}>
          {sheet === "link" ? (
            <>
              {slots}
              {p.setup === "missing" ? (
                <p>
                  Get your client ID and secret from the Plaid Dashboard under
                  Team settings → Keys. Set PLAID_CLIENT_ID, PLAID_SECRET and
                  PLAID_ENV in your container environment and restart Budget
                  Buddy.
                </p>
              ) : p.setup === "locked" ? (
                <>
                  <p>
                    Save your encryption key separately from backups. Run this
                    in a private terminal.
                  </p>
                  <code className="break-all rounded-control bg-sunken p-4">
                    docker compose exec app node apps/server/src/index.ts key
                  </code>
                  <TextField
                    label="Check code from the second line"
                    autoComplete="off"
                    value={text}
                    onChange={(e) => set(e.target.value)}
                    hint="Keep the key itself private."
                  />
                  <Button
                    disabled={!text.trim()}
                    onClick={() => p.onVerify(text)}
                  >
                    Verify code
                  </Button>
                </>
              ) : (
                <>
                  {p.banks.length > 0 && (
                    <p>
                      Already connected? Repair it here instead. Signing in at
                      Plaid uses a slot as soon as you finish, even if you then
                      stop.
                    </p>
                  )}
                  {p.banks.map((b) => (
                    <div key={b.id} className={row}>
                      <span className="min-w-0 truncate">{b.name}</span>
                      <Button size="sm" onClick={() => p.onBank(b, "Repair")}>
                        Repair
                      </Button>
                    </div>
                  ))}
                  {p.duplicate && (
                    <p role="alert">
                      You may already have {p.duplicate}. This sign-in has
                      already used a slot. Finishing adds it as a second
                      connection.
                    </p>
                  )}
                  <Button variant="primary" onClick={p.onLink}>
                    {p.duplicate ? "Finish anyway" : "Continue to Plaid"}
                  </Button>
                </>
              )}
            </>
          ) : (
            sheet && (
              <>
                <p>
                  Disconnect to stop syncing. Your accounts and transaction
                  history stay here.
                </p>
                <Button
                  onClick={() => {
                    p.onBank(sheet, "Disconnect");
                    show();
                  }}
                >
                  Disconnect
                </Button>
                <p>
                  Permanent removal ends access to this bank for good. Your
                  history stays. It won’t return a slot.
                </p>
                {remove && (
                  <TextField
                    label={"Type " + sheet.name + " to confirm"}
                    value={text}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
                <Button
                  variant="danger"
                  disabled={remove && text !== sheet.name}
                  onClick={() => {
                    if (!remove) return confirm(true);
                    p.onBank(sheet, "Remove");
                    show();
                  }}
                >
                  Remove permanently
                </Button>
              </>
            )
          )}
        </div>
      </Drawer>
    </>
  );
}
