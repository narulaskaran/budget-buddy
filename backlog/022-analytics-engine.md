---
id: 22
title: 'Analytics engine'
state: merged
depends: [14, 16]
builder: claude-sonnet-5-5
verifier: gemini-4-neon
commit: 0340c973b1e3f9cab744cd0c8bcd448303208a98
---

## Acceptance

- Area: a query engine in `packages/db` and one route. Item 23 to 28 use it and add no totals of their own
- One validated query: measure (spending, income, net, count, average per month), filters from item 11, date range (fixed or relative, such as "last 3 months"), cash or budget date, group by (category, group, merchant, account, tag, type, day, week, month, year; up to two), compare with the previous period or last year, sort, limit with the rest as "Other", include excluded
- Always from `v_ledger_lines`. For the same question it equals the month summary, the transaction totals and the cash flow, tested on all fixtures and on random ledgers
- Months without data are zero, not missing. A tag grouping says that rows can count twice. Other currencies are left out, with their count
- Cash flow: income, spending by group and category and what is left, as nodes and links that add up exactly; refunds and negative nets don't break it. Unpaired transfers are shown apart
- Overview in one request: free to spend or the comparison, pace points, review count, budgets under pressure, upcoming bills, net this month
- Unusual spending in plain rules: a much larger charge than usual at a merchant, a new recurring charge, a price rise, a category well above its average. Each says why. No model
- With 100,000 transactions: any query under 150 ms, Overview under 200 ms. Query plans are reviewed; indexes are proposed, not added one at a time
