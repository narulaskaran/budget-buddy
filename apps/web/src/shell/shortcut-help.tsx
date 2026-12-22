import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { screens } from "./nav.ts";

export default function ShortcutHelp({
  searchKey,
  open,
  onOpenChange,
}: {
  searchKey: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const rows = [
    { keys: [searchKey], action: "Search and commands" },
    { keys: ["/"], action: "Search and commands" },
    ...screens.map((s) => ({
      keys: ["G", s.key.toUpperCase()],
      action: `Go to ${s.label}`,
    })),
    { keys: ["?"], action: "Show these shortcuts" },
    { keys: ["Esc"], action: "Close what’s open" },
  ];
  return (
    <Dialog title="Keyboard shortcuts" open={open} onOpenChange={onOpenChange}>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
        {rows.map((row) => (
          <div key={row.keys.join()} className="contents">
            <dt className="flex gap-1">
              {row.keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dt>
            <dd>{row.action}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
