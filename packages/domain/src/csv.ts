// CSV that opens the same in a spreadsheet and in a script: UTF-8 with a mark
// so that Excel reads accents, CRLF lines, and amounts as plain decimals.

export const CSV_START = "\uFEFF";

/** Whole cents as "-1234.50", without floating point. */
export function decimal(cents: number): string {
  if (!Number.isSafeInteger(cents))
    throw new Error(`Money must be whole cents: ${cents}`);
  const abs = Math.abs(cents);
  const rest = abs % 100;
  return `${cents < 0 ? "-" : ""}${(abs - rest) / 100}.${String(rest).padStart(2, "0")}`;
}

/**
 * Text a spreadsheet can't take for a formula: one that starts like a formula
 * gets an apostrophe in front, which spreadsheets don't show.
 */
export const csvText = (text: string) =>
  /^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/.test(text) ? `'${text}` : text;

/** One line. Pass free text through `csvText` first; figures as they are. */
export const csvLine = (fields: readonly string[]) =>
  fields
    .map((field) =>
      /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field,
    )
    .join(",") + "\r\n";
