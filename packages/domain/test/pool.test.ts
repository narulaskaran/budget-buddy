import assert from "node:assert/strict";
import { test } from "vitest";
import { Pool } from "../src/pool.ts";
import { forAllSeeds } from "./random.ts";

test("the pool finds what a full scan would", () => {
  forAllSeeds((r) => {
    let day = 0;
    const items = Array.from({ length: r.int(0, 40) }, () => ({
      day: (day += r.int(0, 3)),
      left: r.int(0, 20),
    }));
    const pool = new Pool(
      items,
      (i) => i.day,
      (i) => i.left,
    );
    for (let query = 0; query < 20; query += 1) {
      if (items.length && r.chance(0.3)) {
        const index = r.int(0, items.length - 1);
        items[index]!.left = r.int(0, 20);
        pool.set(index, items[index]!.left);
      }
      const from = r.int(-5, 100);
      const to = from + r.int(0, 40);
      const amount = r.int(1, 20);
      const scan = items.findLastIndex(
        (i) => i.day >= from && i.day <= to && i.left >= amount,
      );
      assert.equal(pool.last(from, to, amount), scan);
    }
  });
});
