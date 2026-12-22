/**
 * How a payment that may be a transfer is asked about. Money coming in can't be
 * "spending" to the person reading, though both count the same way in totals.
 */
export const transferWords = (cents: number) =>
  cents > 0
    ? {
        short: "Transfer, or someone paying you?",
        ask: "Your own account, or someone paying you?",
        other: "Someone else",
        done: "Counted as money from someone else",
      }
    : {
        short: "Transfer or spending?",
        ask: "Your own account, or spending?",
        other: "Spending",
        done: "Counted as spending",
      };
