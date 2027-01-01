# Connections

## Banks

Plaid's free trial covers ten bank logins, **for life**: removing one doesn't give it back. Budget Buddy counts them, asks for the full two years of history each time, and repairs a broken login without using another. The trial is for Plaid teams in the US and Canada.

1. Sign up at [dashboard.plaid.com](https://dashboard.plaid.com), open **Developers**, then **Keys**, and copy the client ID and the **production** secret. To practice with fake banks first, use the sandbox secret and `PLAID_ENV=sandbox`.
2. Put them in `.env` and run `docker compose up -d`:

   ```sh
   PLAID_ENV=production
   PLAID_CLIENT_ID=your client ID
   PLAID_SECRET=your production secret
   ```

3. Save the encryption key. It protects your bank logins in the database and its backups, and **losing it means linking every bank again**. Run this in a terminal only you can see:

   ```sh
   docker compose exec app node apps/server/src/index.ts key
   ```

   Keep the first line in a password manager, apart from your backups. The second line is a short check code.

4. Open **Connections** in a desktop browser, choose **Connect a bank**, type the check code once, and sign in to your bank in Plaid's window. Linking needs a desktop browser; everything else works on a phone.

New transactions arrive every six hours, or when you press Sync.

## Venmo

Your bank only says "Venmo". Connect Gmail from **Connections** and Budget Buddy reads Venmo's own emails, to show who each payment was with and what it was for, for past transactions too. It asks Google for reading only, searches only for emails from Venmo that carry its signature, and keeps just the person, the amount, the note and the time.

Each payment becomes a transaction of its own in a **Venmo** account, on the day it was made, whether the money came from your bank or your Venmo balance. The line at your bank that only moves the money is a transfer and doesn't count; open it to see the payments behind it. What friends pay back lowers your spending in the category it was for, and a category you pick for a payment also goes to others with the same note. The account has no balance and isn't part of your net worth. If someone pays you a fixed share of a bill, set it as the bill's expected credit under **Recurring**.

1. In [Google Cloud](https://console.cloud.google.com/), choose or make a project and turn on the **Gmail API**.
2. Under **Google Auth Platform**, publish the app. While it is in testing, Google signs you out every seven days.
3. Create a client of the type **Desktop app** and download its file.
4. In **Connections**, choose **Connect Gmail**, pick that file, and follow the two steps. Google warns that it hasn't verified the app: it is your own.

Your Google keys are encrypted in the database like the bank ones, and **Disconnect** ends them at Google too.
