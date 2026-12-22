import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField, Select } from "@/components/ui/field";
import { MoneyAmount } from "@/components/money-amount";
import { stack, meta } from "../shared";
import type { BudgetProps } from "./view";
export type Change = {
  id: string;
  action: string;
  name: string;
  target: string;
  color: string;
};
export function Organise({
  groups,
  initial,
  apply,
}: {
  groups: BudgetProps["groups"];
  initial: string;
  apply: (c: Change) => void;
}) {
  const [id, pick] = useState(initial);
  const [action, choose] = useState("Rename");
  const [name, type] = useState("");
  const [target, to] = useState("");
  const [color, set] = useState("Blue");
  const entities = groups.flatMap((g) => [
    { id: g.id, name: g.name, group: true, spent: g.spent },
    ...g.items.map((i) => ({
      id: i.category.id,
      name: i.category.name,
      group: false,
      spent: i.spentCents,
    })),
  ]);
  const item = entities.find((i) => i.id === id);
  const adding = action.startsWith("Add");
  const move = ["Merge", "Delete"].includes(action);
  const options = entities.filter(
    (i) => i.group === item?.group && i.id !== id,
  );
  return (
    <div className={stack}>
      <Select
        label="Group or category"
        value={id}
        options={entities.map((i) => ({ value: i.id, label: i.name }))}
        onChange={(v) => {
          pick(v);
          to("");
        }}
      />
      <Select
        label="Action"
        value={action}
        options={[
          "Rename",
          "Add group",
          "Add category",
          "Move up",
          "Move down",
          "Recolour",
          "Exclude",
          "Merge",
          "Delete",
        ].map((value) => ({ value, label: value }))}
        onChange={choose}
      />
      {(adding || action === "Rename") && (
        <TextField
          label="New name"
          value={name}
          onChange={(e) => type(e.target.value)}
        />
      )}
      {action === "Recolour" && (
        <Select
          label="Colour"
          value={color}
          onChange={set}
          options={[
            "Blue",
            "Orange",
            "Teal",
            "Gold",
            "Pink",
            "Green",
            "Violet",
            "Red",
          ].map((value) => ({ value, label: value }))}
        />
      )}
      {move && (
        <>
          <Select
            label="Move contents to"
            value={target}
            options={options.map((i) => ({ value: i.id, label: i.name }))}
            onChange={to}
          />
          <p className={meta}>
            Move all of {item?.name}, including{" "}
            <MoneyAmount cents={item?.spent ?? null} /> spent this month, before
            removing it.
          </p>
        </>
      )}
      <Button
        variant={action === "Delete" ? "danger" : "primary"}
        disabled={
          (move && !target) || ((adding || action === "Rename") && !name.trim())
        }
        onClick={() => apply({ id, action, name, target, color })}
      >
        {action}
      </Button>
    </div>
  );
}
