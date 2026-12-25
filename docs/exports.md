# Exports

Settings has two downloads. Both are plain files you can open without Budget Buddy, and neither holds a bank key, an access token or the bank's raw records. They do hold all your transactions, so store them with care.

You can also fetch them with a script. The addresses take no key, because only your own network can reach the server:

```sh
curl -OJ http://localhost:8420/api/v1/exports/transactions.csv
curl -OJ http://localhost:8420/api/v1/exports/everything.json
```

## Transactions as CSV

One row for each **ledger line**, newest first. Most transactions are one line. A split transaction is one line for each part, and one spread over several months is one line for each month. The lines of a transaction always add up to its amount.

The file is UTF-8 with a byte order mark, commas between fields and CRLF line ends. Any change to the columns below adds to the right-hand side.

| Column                       | Meaning                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `date`                       | The day the money moved, as `YYYY-MM-DD`                                                                     |
| `budget_date`                | The day it counts for in budgets. Differs from `date` only for a transaction spread over months              |
| `amount`                     | A plain decimal such as `-12.50`. Money out is negative, money in is positive                                |
| `currency`                   | Such as `USD`. Totals on screen count only dollars                                                           |
| `merchant`                   | The name shown in the app                                                                                    |
| `description`                | The bank's own wording                                                                                       |
| `account`                    | The account's name                                                                                           |
| `category`, `category_group` | Empty if it has no category                                                                                  |
| `type`                       | `regular`, `income` or `transfer`                                                                            |
| `counts_as_spending`         | `yes` if it counts in spending totals: regular, in dollars and not excluded. Refunds count, against spending |
| `excluded`                   | `yes` if it, its category or its group is left out of totals                                                 |
| `pending`                    | `yes` until the bank posts it                                                                                |
| `needs_review`               | `yes` while it waits in To Review                                                                            |
| `tags`                       | Separated by `; `                                                                                            |
| `notes`                      | Your note                                                                                                    |
| `transaction_id`             | Stays the same between exports, and for every line of one transaction                                        |
| `split_id`                   | Which part of a split it is. Empty otherwise                                                                 |

Text that a spreadsheet could take for a formula, starting with `=`, `+`, `-` or `@`, has an apostrophe in front of it. A script should remove one leading `'` that comes before one of those characters.

**Filters.** On Transactions, Export gives the rows that match the filters on screen, and their `amount` adds up to the net shown there. The address takes the same filters as the page: copy what follows the `?`.

To find spending, add up `amount` where `counts_as_spending` is `yes` and turn the sign around.

## Everything as JSON

One object. `format` is always `budget-buddy`, `version` is `1` and rises only if something is renamed, removed or changes meaning. New lists and fields may appear without a new version, so ignore what you don't know.

- Money is in whole cents, in fields that end in `Cents`. Out is negative. Balances owed on cards and loans are negative
- Dates are `YYYY-MM-DD` and months `YYYY-MM`
- `null` means not known or not set
- Lists refer to each other by `id`

| List                                               | Holds                                                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`                                         | Whether budgeting is off, where history starts, and the start date that hides older transactions                                                                    |
| `banks`                                            | The banks linked, by name                                                                                                                                           |
| `accounts`                                         | Name, kind, balance, and the last digits of the number. `userName` is your own name for it                                                                          |
| `balances`                                         | Each account's balance by day. `estimated` ones were worked out backwards from transactions                                                                         |
| `categoryGroups`, `categories`                     | `position` is your order. `rolloverStartMonth` is when leftovers began to carry over                                                                                |
| `budgets`                                          | A category's monthly amount from `fromMonth` until the next entry for it                                                                                            |
| `budgetChanges`                                    | Amounts for one month alone                                                                                                                                         |
| `tags`, `transactionTags`                          | Tags, and which transactions have them                                                                                                                              |
| `transactions`                                     | One entry for each transaction, whole, whatever its splits. `refundOf` is the purchase it paid back. `plaidPrimary` and `plaidDetailed` are the bank's own category |
| `splits`                                           | The parts of split transactions                                                                                                                                     |
| `transferPairs`                                    | The two sides of a transfer between your accounts                                                                                                                   |
| `recurring`, `recurringDates`                      | Bills and regular income, and each time they were due                                                                                                               |
| `scheduledCharges`                                 | Charges somebody scheduled: what was expected, its date, and the transaction it was matched to                                                                      |
| `rules`                                            | What each one looks for and does. `priority` is their order                                                                                                         |
| `securities`, `holdings`, `investmentTransactions` | Investments. `quantity` is text, to keep every decimal                                                                                                              |
| `views`, `dashboards`, `dashboardWidgets`          | Saved views and where they are pinned                                                                                                                               |

Not in the file: the history of changes, suggestions from agents, and what the app needs only to talk to your banks. A backup has all of it. To move a household to another server, restore a backup; the app doesn't read this file back.
