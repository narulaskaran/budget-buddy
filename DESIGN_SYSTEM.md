# Budget Buddy design system

Read this before building a screen. The gallery (`/gallery`) shows every component and state; tokens live in `apps/web/src/styles/tokens.css`. If a screen needs something this page doesn't give, add it here and in the gallery first.

## 1. Point of view: colour means something

**Clear, exact, warm, a little playful.** The interface is ink on a quiet ground, and colour is saved for what it can tell you.

- **One answer first.** Each screen has one thing that is plainly biggest. Everything else supports it.
- **The answer is a block of colour.** "Free to spend" sits in one large flat block: mint on track, apricot running ahead, coral over. You know how the month is going before you read a word. There is one block on a page at most, and pages without a verdict have none.
- **Controls are ink.** Buttons, switches, checkboxes and the current page are near-black by day and near-white at night, never a colour, so nothing you can press looks like a warning.
- **Money is the typography.** Large, heavy, rounded figures carry the personality. No decorative icons, gradients, glass or KPI tile walls.
- **Kind, never cute.** Playfulness lives in small moments (a tick that draws itself, the coin that smiles), not in mascots or confetti.

Why: a household opens this for two minutes a day. It has to be read in a glance and feel like something that's on your side, not a bank portal or an analytics console.

## 2. Colour

Use the Tailwind names (`bg-surface`, `text-ink-2`). Default Tailwind colours are removed; never write a hex in a component.

| Token                                | Light                         | Dark                          | Use                                       |
| ------------------------------------ | ----------------------------- | ----------------------------- | ----------------------------------------- |
| `bg`                                 | `#eef1ef`                     | `#0e1211`                     | page and navigation                       |
| `surface`                            | `#ffffff`                     | `#181e1c`                     | panels, list, current page                |
| `sunken`                             | `#e4e9e6`                     | `#242c29`                     | wells, tracks, segmented controls         |
| `raised`                             | `#ffffff`                     | `#202725`                     | popovers, dialogs                         |
| `ink` / `ink-2` / `ink-3`            | `#14201c` `#40504a` `#56655f` | `#eff4f1` `#bac6c1` `#9aa7a1` | text, secondary, quiet                    |
| `line`                               | `#e3e8e5`                     | `#28302d`                     | hairlines                                 |
| `control`                            | `#77837d`                     | `#6d7b75`                     | input and checkbox borders (3:1)          |
| `accent` + `on-accent`               | `#14201c` `#ffffff`           | `#eff4f1` `#14201c`           | primary button, things switched on, today |
| `accent-ink`, `accent-wash`          | `#1f4fc4` `#e2eafc`           | `#a5bfff` `#1d2840`           | waiting for you: review, selected, links  |
| `good` / `warn` / `over` (+ `-wash`) | green, orange, red            | brighter steps                | status in words                           |
| `good-mark`, `warn-mark`, …          | livelier steps                | the same or close             | status as a filled bar (3:1)              |
| `answer-good` / `-warn` / `-over`    | `#a6e6c6` `#ffcf87` `#ffb3a7` | the same                      | the answer's block, through `Answer` only |
| `info`, `focus`                      | blue                          | pale blue                     | links, focus ring                         |

- **Blue is the one colour that is not a verdict**: it marks what is waiting for you or picked out. Green, orange and red always judge money.
- Inside `Answer` the ink tokens become dark in both themes, so the same components work there.
- Panels have no border: they part from the page by tone. Elevation in dark mode is **lighter surfaces**, not bigger shadows. No pure black.
- Status colour always comes with a word and a shape: an alert mark and "Over by $8". Status colours are never series colours. A budget merely running ahead of the month is neutral ink, not a warning colour.
- Skeletons use `--skeleton`, which stays visible on a panel in both themes.
- Fills of `accent` carry `on-accent` text.

**Chart palette** `chart-1` … `chart-8`: blue, orange, teal, gold, pink, green, violet, red, plus `chart-other` (grey). **Charts colour by position, never by category**: the chart components give the first thing drawn `chart-1`, the next `chart-2`, and fold a ninth into "Other", so a caller cannot put two close colours side by side. A category's own colour is for its mark and chip only; a chart must name what it draws. Checked in `e2e/tokens.spec.ts` (3:1 on page and surface; every pair that can sit side by side stays apart for normal, protan, deutan and tritan vision) and on the rendered SVG in `e2e/charts.spec.ts`.

## 3. Type

Both bundled in `apps/web/public/fonts` under the SIL Open Font Licence.

- **Gabarito** (`font-display`): headline money, page and section titles.
- **Instrument Sans**: everything else, including money in rows, tables and charts.

**A type class is the whole recipe**: size, leading, face and weight. Write `text-title`, not `font-display text-title font-medium`. Add a `font-*` weight only to depart from it.

| Class            | Size / line | Face, weight       | Use                                        |
| ---------------- | ----------- | ------------------ | ------------------------------------------ |
| `text-hero`      | 72–104 / 1  | display 600        | the one answer on a screen                 |
| `text-figure-lg` | 40 / 1.1    | display 600        | a panel's headline number                  |
| `text-figure`    | 26 / 1.2    | display 600        | group totals, dialog and state titles      |
| `text-title`     | 36 / 1.1    | display 600        | page `h1`                                  |
| `text-heading`   | 20 / 1.3    | display 600        | section `h2`                               |
| `text-aside`     | 15 / 1.5    | inherits, sans 400 | one plain-words remark per screen, at most |
| `text-body`      | 15 / 1.5    | inherits, sans 400 | default                                    |
| `text-small`     | 13 / 1.45   | inherits, sans 400 | meta, secondary                            |
| `text-micro`     | 12 / 1.35   | inherits           | tags, axis labels. Nothing smaller         |

**All money and every column of numbers uses lining tabular figures** (`MoneyAmount` or `.tabular`). No all-caps labels, no letter-spaced eyebrows.

## 4. Space, shape, depth

- 4 px grid: 4, 8, 12, 16, 24, 32, 48, 64. Sections are 32–48 apart; panel padding is 16 (phone) or 24.
- Radius: `rounded-tag` 7, `rounded-control` 12, `rounded-panel` 24. Buttons and segmented controls are full pills; fields are not, so the two never look alike.
- Depth: flat on `bg` → `panel` (a step in tone) → `raised` popover → modal (scrim + large shadow). **One level of panel**: never a card inside a card. A headline figure sits directly on the page, or in `Answer` when it has a verdict.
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
- **Cents:** always in rows and tables. Headline figures drop `.00` (`$595`) and show other cents smaller (`$290.32`). A budget row's limit and what is left drop `.00` too: limits are nearly always whole dollars. Never round a number that was asked for exactly. Chart axes may compact (`$1.2k`).
- **Typing money**: `MoneyField` takes a size, never a sign. The screen says whether it goes in or out. Everything stays in whole cents (`parseCents`, `fieldText`); never divide by 100 to make a number.
- **Dates** are `YYYY-MM-DD` strings through `lib/date`, which refuses impossible ones.
- **Unknown** is `—` with "unknown" for screen readers, and a word nearby saying what is unknown. Never `$0`.
- **Refunds** are `+` amounts with a "Refund" tag. **Income** is `+` with its category. **Transfers** are neutral `ink-2`, tagged "Transfer", never green.
- **Pending** rows are tagged "Pending". **Excluded** rows are `ink-3` and tagged "Excluded". Don't use opacity (it breaks contrast) or strike-through (it reads as cancelled).
- Amounts never wrap, truncate or shrink away. Names give way first. The one hero figure is sized to its column: put `@container` on the block around it.
- Colour is never the only signal.

## 7. Charts

- One theme (`charts/theme.ts`), lazy ECharts, SVG renderer. Import parts in `charts/echarts.ts` only; `echarts-canvas.ts` adds what a PNG needs.
- One y axis. Hairline gridlines, no axis boxes, 2.5 px lines, bars ≤ 24 px with 4 px rounded ends, 2 px surface gaps.
- **Label directly** (line ends, slice list, node names). A legend box is the last resort.
- Reference lines (pace, average) are dashed `ink-3` and named.
- Estimated stretches of a `TrendChart` (`estimated` on a series) are dashed with hollow dots; say what the two strokes mean beside the chart.
- Text is ink, never the series colour.
- Every chart has a title, a fixed height, a tooltip and the exact values in text: a **"Show as table"** twin, or a list already beside it (the donut).
- Legible at 360 px: fewer ticks and labels, never smaller than 12 px. Labels never touch (`labelStep`).
- Series take palette colours in the order passed, so pass the most important first and keep the order steady.
- With nothing to draw, the chart says what will appear there, at the same height. Don't hide it.
- A single number is not a chart. Use a figure.

## 8. Component map

Look here first; then the gallery. Paths start at `@/`.

| For                             | Use                                                       | From                                       | Key props                                                                      |
| ------------------------------- | --------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------ |
| Page title                      | `PageHeader`                                              | `shell/page-header`                        | `title`, `aside`, `actions`                                                    |
| A titled part of a page         | `Section`                                                 | `components/ui/panel`                      | `title`, `aside`, `action`                                                     |
| A surface (never nested)        | `Panel`                                                   | `components/ui/panel`                      | `className` for padding                                                        |
| Any amount                      | `MoneyAmount`                                             | `components/money-amount`                  | `cents`, `kind`, `size`                                                        |
| Money in a plain string         | `formatMoney`                                             | `lib/money`                                | `cents`, `kind`, `"auto"`                                                      |
| The ledger                      | `TransactionList`                                         | `components/transaction-list`              | `txns` (newest first), `today`, `selectedId`, `onSelect`, `empty`, `virtual`   |
| One transaction                 | `TransactionRow`                                          | `components/transaction-row`               | `txn`, `onSelect`, `selected`, `date`, `action`                                |
| Questions to answer             | `ReviewList`                                              | `components/review-list`                   | `items`, `today`, `onAnswer`                                                   |
| Sortable columns of figures     | `DataTable`                                               | `components/data-table`                    | `caption`, `columns`, `rows`, `rowKey`                                         |
| Search and filters              | `FilterBar`                                               | `components/filter-bar`                    | `fields` (options `{id, label, category?}`), `filters`, `search`               |
| Date range                      | `DateRangePicker`                                         | `components/date-range`                    | `value`, `today`, `onChange`; `onAsk` keeps "Last month" as said               |
| A category                      | `CategoryMark`, `CategoryChip`                            | `components/category`                      | `category`; emoji appear nowhere else                                          |
| State of a row                  | `Tag`                                                     | `components/tag`                           | `tone`, `icon`                                                                 |
| A category changed in place     | `CategoryPicker`                                          | `components/category-picker`               | `category`, `categories`, `likely`, `onPick`                                   |
| Spend against a budget          | `BudgetBar`                                               | `components/budget-bar`                    | `category`, `spentCents`, `budgetCents`, `rolloverCents`, `day`, `daysInMonth` |
| A verdict in colour             | `Answer`                                                  | `components/answer`                        | `tone`: `good`, `warn`, `over`, `plain`                                        |
| The month's answer              | `FreeToSpend`                                             | `components/free-to-spend`                 | `month`, cents free, budget, bills, spent; `daysLeft`, `ahead`                 |
| Money in against out            | `MonthFlow`                                               | `components/month-flow`                    | `inCents`, `outCents`                                                          |
| Bills to come                   | `UpcomingList`                                            | `components/upcoming-list`                 | `bills`, `today`                                                               |
| A figure and its change         | `Kpi`                                                     | `components/kpi`                           | `label`, `cents`, `deltaCents` with `versus`                                   |
| Charts                          | `PaceChart`, `TrendChart`, `InOutChart`                   | `charts/pace-chart`, `trend-`, `bar-`      | cents; months as `YYYY-MM`                                                     |
| Parts of a whole, flows         | `DonutChart`, `SankeyChart`                               | `charts/donut-chart`, `sankey-chart`       | `slices`, `label`; `nodes`, `links`, `summary`                                 |
| Bars by name or over time       | `BarsChart`                                               | `charts/bars-chart`                        | `points`, `series` (≤ 8, or then and now), `lying` for names, `each`           |
| A saved view, drawn             | `ViewChart`, `Total`                                      | `screens/views/view-chart`, `view`         | `show`, `query`, `result`                                                      |
| Actions                         | `Button`, `IconButton`, `buttonClass`                     | `components/ui/button`                     | `variant`, `size`; `label` on icon buttons                                     |
| Detail beside a list            | `Drawer`                                                  | `components/ui/drawer`                     | `title`, `open`, `onOpenChange`                                                |
| A short task; a destructive one | `Dialog`, `ConfirmDialog`                                 | `components/ui/dialog`                     | `title`; `confirmLabel`, `onConfirm`                                           |
| Choices from a button           | `Menu`, `MenuItem`, `SubMenu`, `Popover`, `Tooltip`       | `components/ui/menu`, `popover`, `tooltip` | `trigger`; Tooltip takes `content`                                             |
| Form fields                     | `TextField`, `MoneyField`, `Select`, `Switch`, `Checkbox` | `components/ui/field`                      | `label`, `hint`, `error`                                                       |
| A few visible choices           | `SegmentedControl`                                        | `components/ui/segmented-control`          | `label`, `value`, `options`                                                    |
| Done, with Undo                 | `notify`                                                  | `components/ui/toast`                      | `title`, `undo`, `description`                                                 |
| Nothing yet; something failed   | `EmptyState`, `ErrorState`                                | `components/ui/states`                     | `title`, `actions`, `onRetry`                                                  |
| Changes with their Undo         | `ActivityView`, `ActivitySection`                         | `components/activity`                      | `items`, `left`, `onUndo`; the section fetches its own                         |
| Backups in Settings             | `BackupsView`, `BackupsSection`                           | `components/backups`                       | `data`, `now`, `running`; the section fetches its own                          |
| Backups have stopped            | `BackupWarning`, `useBackupWarning`                       | `components/backup-warning`                | `trouble`, `linkToSettings`; the hook is null while all is well                |
| Loading                         | `Skeleton`, and each component's `…Skeleton`              | `components/ui/skeleton`                   | same size as what replaces it                                                  |
| Code loaded on demand           | `lazyPart`                                                | `components/ui/lazy-part`                  | `loading`, `failed`, `onFail`                                                  |

## 9. Lists, loading and keys

**A list by day** is `TransactionList`: a date heading that sticks while its day scrolls, then one rounded panel of rows with hairlines between them. The selected row is washed and striped inside its panel, and its Review tag turns to surface so it stays visible. Screens own the selection; open its detail in a `Drawer`. It renders every row it is given; a long history passes `virtual` (only rows in view, more on approach, back to the same place).

**The category column**: from 1280 px a ledger row can carry its category as a control (`filing`), so refiling is one click and a few letters. Narrower rows say it under the name, and the drawer changes it.

**Budgets in a list** are one line each from 36 rem of room (name and status, bar, amounts), so they read down their columns; narrower, the bar has its own line. Pace leaves bills out: a bill that is paid is never "running ahead".

**What is ahead comes first**: a list that mixes what is due with what is done puts what is due on top, under its own heading.

**Search** (Ctrl K) lists screens and actions at once, then categories, accounts and transactions that match two letters or more.

**Filters** are sentences under an optional search field. Options carry ids; filters store the id, never the label.

**Loading and failure**: every block has a skeleton of its own size. Lazy routes show the pending page. A part that cannot load says so where it was asked for, with a way to try again. Nothing is ever a blank page.

**Keys**: J and K move through a queue, Enter accepts a suggestion. A question with two answers has no default: O and S answer it. `g` then a letter navigates from anywhere outside a field or overlay.

**High contrast** (`forced-colors`): a mark drawn as a filled box needs `data-mark` (`track`, `fill`, …) or it disappears; a colour swatch needs `data-swatch`. The rules are at the end of `styles/components.css`.

**The server's security policy** allows scripts, styles and fonts from our own origin only: no inline scripts, `<style>` elements or `style` attributes written into HTML. Styles set from JavaScript are fine.

**Data in a screen** comes from shared pieces in `@/lib`. `api`: the typed client, `unwrap`, `everyPage` and the query `keys`; `queries`: today (`useStatus`), categories, accounts, tags.
`changes`: `useChanges().run({title, apply, send})` shows a change at once, puts it back if the server refuses, and offers Undo; `undo()` takes back the last one.
`address`: filters as the API's own query parameters, so put them in the route's search and pass the same object to the server.
`months`: `monthOf`, `addMonths`, `monthDates`, `readMonth` (a `?month=YYYY-MM` from the address). Dates stay strings.
`history`: `cameBack()` says to return to the old place instead of the top.

## 10. Density

Comfortable, not airy. A transaction row is 60 px; on a 390 × 844 phone at least six rows are visible on the list screen. Touch targets are at least 44 px on phones, 32 px with a mouse. Content is at most 1200 px wide.

## 11. Voice

Plain, warm, specific, brief. Second person, sentence case, no jargon, no blame.

- **Labels** name the thing: "Free to spend", "Coming up", not "Liquidity" or "Upcoming obligations".
- **Buttons** say what happens: "Connect a bank", "Mark reviewed". Destructive ones name the loss: "Disconnect Harbor Credit Union".
- **To Review** lists questions that change the number (transfer or spending?) before confirmations.
- **Empty states**: what will be here, then what to do next. "Your budgets will live here. Set one for groceries and we'll pace it for you."
- **Errors**: what happened, what is safe, what to do. "Couldn't load transactions. Your data is fine. Try again."
- **Asides** are honest, not cheerful about bad news: "A touch ahead of pace", never "Uh oh!".
- At most one exclamation mark in the whole app. Currently none.

## 12. Visual rubric

A reviewer looks at dark, light and phone screenshots. Any **fail** blocks the screen.

| #   | Pass                                                                                                                      | Fail                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Squint: one element dominates and answers the screen's question                                                           | Several equal boxes; the eye has nowhere to start                  |
| 2   | Layout sized by importance                                                                                                | A grid of identical cards or a wall of KPI tiles                   |
| 3   | Money is tabular, aligned on the right in columns, written per §6                                                         | Digits jitter, mixed cents, colour alone shows direction           |
| 4   | Spacing on the 4 px grid; related things closer than unrelated; nothing within 12 px of a panel edge                      | Uneven gaps, crowding, labels floating between two groups          |
| 5   | Dark shows three surface levels; colour only where it means something                                                     | Flat black slab, glow effects, or colour on a plain control        |
| 6   | Light has crisp ink, panels plainly whiter than the page                                                                  | Washed out, grey-on-grey                                           |
| 7   | Phone: no sideways scroll at 360, the answer is visible without scrolling, 44 px targets, bottom bar never covers content | A squeezed desktop                                                 |
| 8   | Long names wrap once or end in an ellipsis; amounts are whole; no truncated navigation                                    | Cut or wrapped amounts, two-line buttons                           |
| 9   | Charts readable at 360, directly labelled, palette in order, table twin                                                   | Legend hunting, overlapping labels, tiny text                      |
| 10  | Loading matches final geometry; empty and error states are designed                                                       | Spinner in a void, jumping layout, "No data"                       |
| 11  | Sentence case, plain words, icons only where they aid action or wayfinding                                                | All-caps labels, icons as decoration, emoji outside category chips |
| 12  | Looks like Budget Buddy                                                                                                   | Default shadcn, purple gradient, glass blur                        |

Machines check contrast, palette distance, tabular figures, overflow, layout shift, keyboard focus, same-origin requests, reduced motion, theme flash and axe (`e2e/`). Add each new route to `e2e/support/app.ts` so they cover it. They can't check taste: `pnpm check:full` writes pictures to `test-results/screenshots`. Look at them at real size.
