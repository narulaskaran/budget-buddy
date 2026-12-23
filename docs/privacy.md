# Privacy

Budget Buddy runs on your own server, for you. The people who write it run no service behind it: they never receive your data, and the app has no analytics, tracking or advertising.

## What it reads

- **Your banks**, through [Plaid](https://plaid.com) with your own Plaid keys: accounts, balances and transactions. It can't move money.
- **Your Gmail**, only if you connect it, with your own Google client. Google's permission is for reading only, and covers the whole mailbox. Budget Buddy uses it to search for emails from Venmo's address and to read those. It never sends, changes or deletes an email.

## What it keeps

All of it stays in the database on your server and in the backups you make of it. From a Venmo email it keeps who the payment was with, the amount, the note, the time, how it was paid and the reference numbers that tell payments apart. It doesn't keep the email. It also keeps your Gmail address, to show which mailbox is connected. Bank and Google keys are encrypted.

## Who gets it

Nobody, unless you choose to. Budget Buddy talks to Plaid and Google only to fetch your own data. An AI agent sees your data only if you add it in Settings, and then the company that runs its model may see what it reads. If you add a webhook in Settings, the address you choose is sent the merchant, amount and date of a scheduled charge that never arrived, and the name of a bank that stopped answering. What Budget Buddy gets from Google is used only to show you your own payments. It isn't sold, used for advertising or used to train models.

## Removing it

- **Disconnect** under Venmo emails deletes the Google keys and asks Google to end the permission. You can also end it in your [Google account](https://myaccount.google.com/connections). What was already learned about your payments stays with your transactions.
- To remove everything, delete the app's data folder and its backups.

Questions: open an [issue](https://github.com/narulaskaran/budget-buddy/issues), without private details in it.
