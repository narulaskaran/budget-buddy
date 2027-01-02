# Budget Buddy design system

Read this before building a screen. The gallery (`/gallery`) shows every component and state; tokens live in `apps/web/src/styles/tokens.css`. If a screen needs something this page doesn't give, add it here and in the gallery first.

## 1. Point of view: cobalt on graphite

**Clear, exact, warm, a little playful.** A household's own statement: a white working surface by day and a near-black one by night, neutral ink, hairlines, and figures that line up. Cobalt is the one working colour. The one bit of gold is the coin, and the budget ring around the buddy that smiles.

- **One answer first.** A page about money opens with its `Statement`: one quiet strip holding the figure people came for and the sum behind it. It is in the same place on every page, and there is one at most.
- **Then what to do about it.** What needs an answer comes before what is only interesting, and what could change the big number stands right under it with the way to settle it.
- **The page is the surface.** Lists sit straight on it as rows with hairlines between them. A box is for something that has to hold together: a form, a dashboard card, an empty state.
- **Blue acts, status judges.** Blue is for what can be pressed, what is picked and what is measured. Green, amber and red only ever judge money, in a few words with a mark, never as a slab.
- **Gold is the coin**: the ring in the logo, and today on the pace chart. Nothing else.
- **Kind, never cute.** Playfulness lives in small moments (a tick that draws itself, the coin), not in mascots, confetti or slogans.

Why: a household opens this for two minutes a day, often on a phone. It has to be read in a glance and acted on without scrolling about, and feel like something that's on your side.

## 2. Colour

Use the Tailwind names (`bg-surface`, `text-ink-2`). Default Tailwind colours are removed; never write a hex in a component.

| Token                       | Light                         | Dark                          | Use                                                   |
| --------------------------- | ----------------------------- | ----------------------------- | ----------------------------------------------------- |
| `bg`, `surface`             | `#ffffff`                     | `#090a0c` `#121315`           | the page; a box on it                                 |
| `rail`                      | `#f4f6f8`                     | `#050506`                     | navigation, the band over a day or part of a list     |
| `statement`                 | `#eaf1fd`                     | `#17191f`                     | the strip that opens a page, through `Statement` only |
| `sunken`                    | `#e9ebef`                     | `#212326`                     | wells, tracks, segmented controls                     |
| `raised`                    | `#ffffff`                     | `#1a1c1e`                     | popovers, dialogs                                     |
| `ink` / `ink-2` / `ink-3`   | `#191d25` `#484d56` `#5e636d` | `#eff0f2` `#bfc1c5` `#999ba1` | text, secondary, quiet                                |
| `line`, `line-strong`       | `#dfe1e5` `#bec1c7`           | `#26282b` `#414449`           | between rows; above a list, around a button           |
| `control`                   | `#7c8089`                     | `#71747b`                     | input and checkbox borders (3:1)                      |
| `accent` + `on-accent`      | `#0f55db` `#ffffff`           | `#286bef` `#ffffff`           | primary button, things switched on, budget bars       |
| `accent-ink`, `accent-wash` | `#0f55db` `#e3edff`           | `#86b2fa` `#192948`           | links, the current page, selected, waiting            |
| `good` / `warn` / `over`    | green, amber, red             | brighter steps                | status in words (+ `-wash` behind a notice)           |
| `good-mark`, `warn-mark`, … | livelier steps                | brighter steps                | status as a filled bar (3:1)                          |
| `coin`                      | `#ffd166`                     | the same                      | today on a chart                                      |
| `logo-tile`, `logo-ring`    | none, `#f2b01e`               | `#142840` `#ffd166`           | the logo's ground (none by day), its filled ring      |
| `logo-track`, `logo-face`   | `#dfe1e5` `#142840`           | `#35506f` `#ffffff`           | the logo's unfilled ring, its face                    |
| `info`, `focus`             | blue                          | pale blue                     | links, focus ring                                     |

- Status colour always comes with a word and a shape: `Verdict` beside a figure, "Over by $8" with an alert mark on a budget. Status colours are never series colours. A budget merely running ahead of the month says so in neutral ink.
- A budget's bar is blue while there is room; only one nearly used or over it takes a status colour, so those are the ones seen.
- Panels have a hairline border and no shadow. Elevation in dark mode is **lighter surfaces**, not bigger shadows. No pure black.
- **Greys are neutral in both themes**: the blue of a page comes from what is blue on it, not from tinted grounds. The strip that opens a page is a pale blue by day and plain graphite by night.
- Skeletons use `--skeleton`, which stays visible on every ground in both themes.
- Fills of `accent` carry `on-accent` text.

**Chart palette** `chart-1` … `chart-8`: blue, orange, teal, gold, pink, green, violet, red, plus `chart-other` (grey). **Charts colour by position, never by category**: the chart components give the first thing drawn `chart-1`, the next `chart-2`, and fold a ninth into "Other", so a caller cannot put two close colours side by side. A category's own colour is for its mark and chip only; a chart must name what it draws. Checked in `e2e/tokens.spec.ts` (3:1 on page and surface; every pair that can sit side by side stays apart for normal, protan, deutan and tritan vision) and on the rendered SVG in `e2e/charts.spec.ts`.

## 3. Type

One family: **IBM Plex Sans** (variable, 400–700), bundled in `apps/web/public/fonts` under the SIL Open Font Licence. Its figures are open and true tabular, which is most of what this app writes.

**A type class is the whole recipe**: size, leading and weight. Add a `font-*` weight only to depart from it.

| Class            | Size / line | Weight   | Use                                        |
| ---------------- | ----------- | -------- | ------------------------------------------ |
| `text-hero`      | 48–68 / 1   | 600      | the one answer, in a `Statement`           |
| `text-figure-lg` | 32 / 1.15   | 600      | a panel's headline number                  |
| `text-title`     | 28 / 1.2    | 600      | page `h1`; 20 in the phone's bar           |
| `text-figure`    | 22 / 1.25   | 600      | supporting totals, dialog and state titles |
| `text-heading`   | 17 / 1.35   | 600      | section `h2`                               |
| `text-aside`     | 15 / 1.5    | inherits | one plain-words remark per screen, at most |
| `text-body`      | 15 / 1.5    | inherits | default                                    |
| `text-small`     | 13 / 1.45   | inherits | meta, secondary                            |
| `text-micro`     | 12 / 1.35   | inherits | tags, axis labels. Nothing smaller         |

In a headline figure the currency sign and cents are set at three quarters, on the baseline, so the dollars are read first.

**All money and every column of numbers uses lining tabular figures** (`MoneyAmount` or `.tabular`). No all-caps labels, no letter-spaced eyebrows.

## 4. Space, shape, depth

- 4 px grid: 4, 8, 12, 16, 24, 32, 48, 64. Sections are 32 apart; panel padding is 16 (phone) or 24.
- Radius: `rounded-tag` 4, `rounded-control` 8, `rounded-panel` 12. Drawers and dialogs are 16. Only bars, switches and counts are fully round.
- Depth: flat on `bg` → `raised` popover → modal (scrim + large shadow). **One level of panel**: never a card inside a card, and nothing boxed inside a `Statement`.
- A list is `Rows`: a stronger rule on top, hairlines between. A row that can be pressed is an `open-row`, washed a little past the text on both sides. Its text lines up with the headings around it.
- Two columns are about 3 to 2: what needs doing on the left, what to know on the right. On a phone the same parts are put in order of use, not stacked column by column.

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
- **Which way it went** is written beside a transaction's amount: "Spent" or "Received", and "Moved out" or "Moved in" for a transfer. The drawer names the account too (`flowPlace`).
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
- Reference lines (pace, average) are dashed `ink-3` and named. Today is the gold coin.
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
| Page title                      | `PageHeader`                                              | `shell/page-header`                        | `title`, `aside`, `actions`, `back`                                            |
| The figures that open a page    | `Statement`                                               | `components/statement`                     | `aria-label`; one to a page                                                    |
| How a figure stands             | `Verdict`                                                 | `components/statement`                     | `tone`: `good`, `warn`, `over`; the word as its child                          |
| A titled part of a page         | `Section`                                                 | `components/ui/panel`                      | `title`, `aside`, `action`                                                     |
| A list on the page              | `Rows`                                                    | `components/ui/panel`                      | `className`; `open-row` on rows that can be pressed                            |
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
| A category changed in place     | `CategoryPicker`                                          | `components/category-picker`               | `category`, `type`, `categories`, `rest`, `onPick`                             |
| A category in a form            | `CategoryField`; `CategoryChoices` is the list alone      | `components/category-picker`               | `label`, `category`, `type`, `rest`, `none`, `onPick`                          |
| Spend against a budget          | `BudgetBar`                                               | `components/budget-bar`                    | `category`, `spentCents`, `budgetCents`, `rolloverCents`, `day`, `daysInMonth` |
| The month's answer              | `FreeToSpend`                                             | `components/free-to-spend`                 | `month`, cents free, budget, bills, spent; `daysLeft`, `ahead`, `wide`         |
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

**A list by day** is `TransactionList`: a date heading that sticks while its day scrolls, then its rows with hairlines between them, one unbroken run from day to day. The selected row is washed and striped, and its Review tag turns to surface so it stays visible. Screens own the selection; open its detail in a `Drawer`. It renders every row it is given; a long history passes `virtual` (only rows in view, more on approach, back to the same place).

**The ledger's columns**: from 1280 px, given `filing`, a row is one line of a table: merchant, category, account, state, amount. The category is a control, so refiling is one click and a few letters. The columns hold while rows are being selected. Narrower, the row says the rest under the name, and the drawer changes it.

**Budgets in a list** are one line each from 40 rem of room (name, bar, spent of the limit, left), so they read down their columns; narrower, the bar has its own line. Pace leaves bills out: a bill that is paid is never "running ahead".

**Type, then category**: a category belongs to spending, income or transfers, so wherever both are set the type stands first, as a `SegmentedControl`, and the category list holds only what fits it. `rest="ask"` adds "Show all categories" at the end; picking one of those asks first, in place, because the type goes with it. A bill has no type to keep to, so its form (`rest="behind"` or `"shown"`) offers the rest without asking. Names and rules for types are in `@/lib/txn-type`: never tell a category's type from its name.

**What is ahead comes first**: a list that mixes what is due with what is done puts what is due on top, under its own heading.

**Search** (Ctrl K) lists screens and actions at once, then categories, accounts and transactions that match two letters or more.

**Filters** are sentences under an optional search field. Options carry ids; filters store the id, never the label.

**Loading and failure**: every block has a skeleton of its own size. Lazy routes show the pending page. A part that cannot load says so where it was asked for, with a way to try again. Nothing is ever a blank page.

**Keys**: J and K move through a queue, Enter takes the first thing offered, on every screen: it accepts a suggestion, or marks reviewed where there is none. R keeps a suggested row as it is. A question with two answers has no default: O and S answer it. `g` then a letter navigates from anywhere outside a field or overlay.

**High contrast** (`forced-colors`): a mark drawn as a filled box needs `data-mark` (`track`, `fill`, …) or it disappears; a colour swatch needs `data-swatch`. The rules are at the end of `styles/components.css`.

**The server's security policy** allows scripts, styles and fonts from our own origin only: no inline scripts, `<style>` elements or `style` attributes written into HTML. Styles set from JavaScript are fine.

**Data in a screen** comes from shared pieces in `@/lib`. `api`: the typed client, `unwrap`, `everyPage` and the query `keys`; `queries`: today (`useStatus`), categories, accounts, tags.
`changes`: `useChanges().run({title, apply, send})` shows a change at once, puts it back if the server refuses, and offers Undo; `undo()` takes back the last one.
`address`: filters as the API's own query parameters, so put them in the route's search and pass the same object to the server.
`months`: `monthOf`, `addMonths`, `monthDates`, `readMonth` (a `?month=YYYY-MM` from the address). Dates stay strings.
`history`: `cameBack()` says to return to the old place instead of the top.

## 10. Density

Comfortable, not airy. A transaction row is 60 px, 52 in columns; on a 390 × 844 phone at least six rows are visible on the list screen. A phone's page title sits in the top bar, so the page starts at once. Touch targets are at least 44 px on phones, 32 px with a mouse. Content is at most 1200 px wide.

On phones, keep the pace curve directly below Free to Spend. Put the budget calculation behind the month’s breakdown and preview up to two categories that need attention, over budget first. The full category list stays grouped.

Transaction status sits beside the merchant on phones. On wide screens, use the same grid for column labels and rows. Keep the direction of money under the amount. In Recurring, bills are due and incoming payments are expected.

## 11. Voice

Plain, warm, specific, brief. Second person, sentence case, no jargon, no blame.

- **Labels** name the thing: "Free to spend", "Coming up", not "Liquidity" or "Upcoming obligations".
- **Buttons** say what happens: "Connect a bank", "Mark reviewed". Destructive ones name the loss: "Disconnect Harbor Credit Union".
- **To Review** lists questions that change the number (transfer or spending?) before confirmations. A click that answers a row holds the list still for 200 ms, and ignores another click, so that the next row can’t slide under a second click.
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
| 5   | Dark shows three surface levels; status colour only where it judges money                                                 | Flat black slab, glow effects, or status colour on a plain control |
| 6   | Light has crisp ink, and edges line up without boxes                                                                      | Washed out, grey-on-grey                                           |
| 7   | Phone: no sideways scroll at 360, the answer is visible without scrolling, 44 px targets, bottom bar never covers content | A squeezed desktop                                                 |
| 8   | Long names wrap once or end in an ellipsis; amounts are whole; no truncated navigation                                    | Cut or wrapped amounts, two-line buttons                           |
| 9   | Charts readable at 360, directly labelled, palette in order, table twin                                                   | Legend hunting, overlapping labels, tiny text                      |
| 10  | Loading matches final geometry; empty and error states are designed                                                       | Spinner in a void, jumping layout, "No data"                       |
| 11  | Sentence case, plain words, icons only where they aid action or wayfinding                                                | All-caps labels, icons as decoration, emoji outside category chips |
| 12  | Looks like Budget Buddy                                                                                                   | Default shadcn, purple gradient, glass blur                        |

Machines check contrast, palette distance, tabular figures, overflow, layout shift, keyboard focus, same-origin requests, reduced motion, theme flash and axe (`e2e/`). Add each new route to `e2e/support/app.ts` so they cover it. They can't check taste: `pnpm check:full` writes pictures to `test-results/screenshots`. Look at them at real size.
