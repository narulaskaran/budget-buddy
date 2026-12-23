// Money never jitters: figures are tabular wherever an amount is written, and
// the bundled fonts really do give every digit the same width.
import { test, expect, open, everyPage } from "./support/app.ts";

test("amounts use tabular figures on every page", async ({ page }) => {
  for (const path of everyPage) {
    await open(page, path);
    const loose = await page.evaluate(() => {
      const amounts = new Set<Element>(
        document.querySelectorAll("[data-money]"),
      );
      const walk = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walk.nextNode(); node; node = walk.nextNode())
        if (/\$\s?\d/.test(node.textContent ?? ""))
          amounts.add(node.parentElement!);
      return [...amounts]
        .filter(
          (el) =>
            !getComputedStyle(el).fontVariantNumeric.includes("tabular-nums"),
        )
        .map((el) => el.outerHTML.slice(0, 120));
    });
    expect(loose, path).toEqual([]);
  }
});

test("every digit is as wide as every other", async ({ page }) => {
  await open(page, "/gallery");
  const spread = await page.evaluate(async () => {
    const result: Record<string, number> = {};
    for (const family of ["--font-sans", "--font-display"]) {
      for (const weight of [400, 600]) {
        const span = document.createElement("span");
        span.style.cssText = `font-family: var(${family}); font-weight: ${weight}; font-size: 100px; position: absolute; white-space: pre; font-variant-numeric: lining-nums tabular-nums`;
        document.body.append(span);
        await document.fonts.load(
          `${weight} 100px ${getComputedStyle(span).fontFamily}`,
        );
        const widths = [..."0123456789"].map((digit) => {
          span.textContent = digit.repeat(10);
          return span.getBoundingClientRect().width;
        });
        result[`${family} ${weight}`] =
          Math.max(...widths) - Math.min(...widths);
        span.remove();
      }
    }
    return result;
  });
  for (const [face, difference] of Object.entries(spread))
    expect(difference, face).toBeLessThan(0.5);
});
