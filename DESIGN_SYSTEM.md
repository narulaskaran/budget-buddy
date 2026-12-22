# Budget Buddy design system

Read this before building a screen. The gallery (`/gallery`) shows every component and state; tokens live in `apps/web/src/styles/tokens.css`. If a screen needs something this page doesn't give, add it here and in the gallery first.

## 1. Point of view: the household ledger

A well-kept paper ledger that happens to be quick: **calm, exact, warm, a little playful**.

- **One answer first.** Each screen has one thing that is plainly biggest. Everything else supports it.
- **Money is the typography.** Large serif figures carry the personality, so chrome stays quiet: no decorative icons, gradients, glass or KPI tile walls.
- **Ink and paper, then night.** Light is the daytime version: cool, near-white, white panels and navy ink. Dark is a deep navy room with lit surfaces, designed separately, not inverted.
- **One warm spark.** Marigold marks the thing you can do next and where "today" is. Nothing else.
- **Kind, never cute.** Playfulness lives in small moments (a tick that draws itself, an italic aside), not in mascots or confetti.

Why: a household opens this for two minutes a day. It has to be read in a glance and feel like something that's on your side, not a bank portal or an analytics console.

## 2. Colour

Use the Tailwind names (`bg-surface`, `text-ink-2`). Default Tailwind colours are removed; never write a hex in a component.

| Token                                | Light                         | Dark                          | Use                               |
| ------------------------------------ | ----------------------------- | ----------------------------- | --------------------------------- |
| `bg`                                 | `#f4f6fb`                     | `#090f1f`                     | page                              |
| `surface`                            | `#ffffff`                     | `#111a31`                     | panels, list, nav                 |
| `sunken`                             | `#ebeef6`                     | `#0c1327`                     | wells, tracks, segmented controls |
| `raised`                             | `#ffffff`                     | `#19233f`                     | popovers, dialogs, hover          |
| `ink` / `ink-2` / `ink-3`            | `#101c3a` `#404d6b` `#5a6684` | `#ecf0f9` `#b4bed5` `#929dba` | text, secondary, quiet            |
| `line`                               | `#dfe4ee`                     | `#232e4c`                     | hairlines                         |
| `control`                            | `#7d88a3`                     | `#5f6e96`                     | input and checkbox borders (3:1)  |
| `accent` + `on-accent`               | `#eca63a` `#17213a`           | `#f2b450` `#131c33`           | primary button, today marker      |
| `accent-ink`, `accent-wash`          | `#855000` `#fdf0d3`           | `#f6c675` `#2d2619`           | marigold text, selected state     |
| `good` / `warn` / `over` (+ `-wash`) | jade, burnt orange, rose      | brighter steps                | status only                       |
| `info`, `focus`                      | blue                          | pale blue                     | links, focus ring                 |

- Elevation in dark mode is **lighter surfaces plus a faint top edge**, not bigger shadows. No pure black or white.
- Status colour always comes with a word and a shape: an alert mark and "Over by $8". Status colours are never series colours. A budget merely running ahead of the month is neutral ink, not a warning colour.
- Skeletons use `--skeleton`, which stays visible on a panel in both themes.
- Fills of `accent` carry `on-accent` text. Marigold on paper is too faint to be a meaningful mark alone: pair it with an ink ring or use `accent-ink`.

**Chart palette** `chart-1` … `chart-8`: blue, orange, teal, gold, pink, green, violet, red, plus `chart-other` (grey). The order is the colourblind-safety mechanism: assign in order, never cycle, never generate a ninth (fold into "Other"). A category keeps its colour everywhere. Values and checks: `tokens.css`, `e2e/tokens.spec.ts` (3:1 on page and surface; neighbouring slots ΔE ≥ 8 under protanopia and deuteranopia). Only neighbours are guaranteed apart, so direct labels and gaps carry identity, never hue alone.

## 3. Type

Both bundled in `apps/web/public/fonts` under the SIL Open Font Licence.

- **Newsreader** (serif, optical sizes): headline money, page and section titles, the italic aside.
- **Instrument Sans**: everything else, including money in rows, tables and charts.

| Class            | Size / line | Face, weight | Use                                        |
| ---------------- | ----------- | ------------ | ------------------------------------------ |
| `text-hero`      | 72–112 / 1  | serif 420    | the one answer on a screen                 |
| `text-figure-lg` | 36 / 1.1    | serif 460    | a panel's headline number                  |
| `text-figure`    | 24 / 1.2    | serif 500    | group totals                               |
| `text-title`     | 30 / 1.15   | serif 500    | page `h1`                                  |
| `text-heading`   | 19 / 1.3    | serif 560    | section `h2`                               |
| `text-body`      | 15 / 1.5    | sans 400     | default                                    |
| `text-small`     | 13 / 1.45   | sans 400     | meta, secondary                            |
| `text-micro`     | 12 / 1.35   | sans 500     | tags, axis labels. Nothing smaller         |
| `aside`          | 17 / 1.45   | serif italic | one plain-words remark per screen, at most |

**All money and every column of numbers uses lining tabular figures** (`MoneyAmount` or `.tabular`). No all-caps labels, no letter-spaced eyebrows.

## 4. Space, shape, depth

- 4 px grid: 4, 8, 12, 16, 24, 32, 48, 64. Sections are 32–48 apart; panel padding is 16 (phone) or 24.
- Radius: `rounded-tag` 6, `rounded-control` 10, `rounded-panel` 18, pills full.
- Depth: flat on `bg` → `panel` (hairline + soft shadow) → `raised` popover → modal (scrim + large shadow). **One level of panel**: never a card inside a card. The headline sits directly on the page.
- Panels are not a uniform grid. Size them by importance; use lists and rules inside them.

## 5. Motion

| Token        | Duration | For                                  |
| ------------ | -------- | ------------------------------------ |
| `--dur-fast` | 120 ms   | hover, press, colour                 |
| `--dur-base` | 200 ms   | popovers, rows leaving               |
| `--dur-slow` | 320 ms   | drawers, bars filling on first paint |

Ease `cubic-bezier(.2,.8,.2,1)`. Motion explains where something went; nothing loops except a loading shimmer. Under `prefers-reduced-motion` every duration is effectively zero, nothing slides or scales, and charts don't animate.

## 6. Writing money

`MoneyAmount` is the only way to show money. It takes integer cents (negative is money out) or `null`.

| `kind`    | Out / negative | In / positive        | Use                                              |
| --------- | -------------- | -------------------- | ------------------------------------------------ |
| `flow`    | `$130.00`      | `+$25.00`, in `good` | transaction rows. A bare amount is money out     |
| `balance` | `−$2,000.00`   | `$2,000.00`          | balances, net worth, anything that can be either |
| `delta`   | `−$40.00`      | `+$40.00`            | changes and differences                          |

- The minus is U+2212. Screen readers hear "spent", "received" or "minus" as words.
- **Cents:** always in rows and tables. Headline figures drop `.00` (`$595`) and show other cents smaller (`$290.32`). Never round a number that was asked for exactly. Chart axes may compact (`$1.2k`).
- **Unknown** is `—` with "unknown" for screen readers, and a word nearby saying what is unknown. Never `$0`.
- **Refunds** are `+` amounts with a "Refund" tag. **Income** is `+` with its category. **Transfers** are neutral `ink-2`, tagged "Transfer", never green.
- **Pending** rows are tagged "Pending". **Excluded** rows are `ink-3` and tagged "Excluded". Don't use opacity (it breaks contrast) or strike-through (it reads as cancelled).
- Amounts never wrap, truncate or shrink away. Names give way first.
- Colour is never the only signal.

## 7. Charts

- One theme (`charts/theme.ts`), lazy ECharts, SVG renderer. Import parts in `charts/echarts.ts` only.
- One y axis. Hairline gridlines, no axis boxes, 2.5 px lines, bars ≤ 24 px with 4 px rounded ends, 2 px surface gaps.
- **Label directly** (line ends, slice list, node names). A legend box is the last resort.
- Reference lines (pace, average) are dashed `ink-3` and named.
- Text is ink, never the series colour.
- Every chart has a title, a fixed height, a tooltip and the exact values in text: a **"Show as table"** twin, or a list already beside it (the donut).
- Legible at 360 px: fewer ticks and labels, never smaller than 12 px.
- A single number is not a chart. Use a figure.

## 8. Density

Comfortable, not airy. A transaction row is 60 px; on a 390 × 844 phone at least six rows are visible on the list screen. Touch targets are at least 44 px on phones, 32 px with a mouse. Content is at most 1160 px wide.

## 9. Voice

Plain, warm, specific, brief. Second person, sentence case, no jargon, no blame.

- **Labels** name the thing: "Free to spend", "Coming up", not "Liquidity" or "Upcoming obligations".
- **Buttons** say what happens: "Connect a bank", "Mark reviewed". Destructive ones name the loss: "Disconnect Harbor Credit Union".
- **To Review** lists questions that change the number (transfer or spending?) before confirmations.
- **Empty states**: what will be here, then what to do next. "Your budgets will live here. Set one for groceries and we'll pace it for you."
- **Errors**: what happened, what is safe, what to do. "Couldn't load transactions. Your data is fine. Try again."
- **Asides** are honest, not cheerful about bad news: "A touch ahead of pace", never "Uh oh!".
- At most one exclamation mark in the whole app. Currently none.

## 10. Visual rubric

A reviewer looks at dark, light and phone screenshots. Any **fail** blocks the screen.

| #   | Pass                                                                                                                      | Fail                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Squint: one element dominates and answers the screen's question                                                           | Several equal boxes; the eye has nowhere to start                  |
| 2   | Layout sized by importance                                                                                                | A grid of identical cards or a wall of KPI tiles                   |
| 3   | Money is tabular, aligned on the right in columns, written per §6                                                         | Digits jitter, mixed cents, colour alone shows direction           |
| 4   | Spacing on the 4 px grid; related things closer than unrelated; nothing within 12 px of a panel edge                      | Uneven gaps, crowding, labels floating between two groups          |
| 5   | Dark shows three surface levels and marigold stays a spark                                                                | Flat navy slab, black, glow effects, or orange everywhere          |
| 6   | Light has crisp ink, visible hairlines, panels separate from the page                                                     | Washed out, grey-on-grey                                           |
| 7   | Phone: no sideways scroll at 360, the answer is visible without scrolling, 44 px targets, bottom bar never covers content | A squeezed desktop                                                 |
| 8   | Long names wrap once or end in an ellipsis; amounts are whole; no truncated navigation                                    | Cut or wrapped amounts, two-line buttons                           |
| 9   | Charts readable at 360, directly labelled, palette in order, table twin                                                   | Legend hunting, overlapping labels, tiny text                      |
| 10  | Loading matches final geometry; empty and error states are designed                                                       | Spinner in a void, jumping layout, "No data"                       |
| 11  | Sentence case, plain words, icons only where they aid action or wayfinding                                                | All-caps labels, icons as decoration, emoji outside category chips |
| 12  | Looks like Budget Buddy                                                                                                   | Default shadcn, purple gradient, glass blur                        |

Machines check contrast, palette distance, tabular figures, overflow, layout shift, keyboard focus, same-origin requests, reduced motion, theme flash and axe (`e2e/`). Add each new route to `e2e/support/app.ts` so they cover it. They can't check taste: `pnpm check:full` writes pictures to `test-results/screenshots`. Look at them at real size.
