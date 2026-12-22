// Windows high contrast replaces backgrounds with the page colour. Every mark
// that carries meaning must still be there.
import { test, expect, open, gallery, sample } from "./support/app.ts";

for (const theme of ["light", "dark"] as const) {
  test.describe(`forced colours, ${theme}`, () => {
    test.use({ colorScheme: theme });

    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ forcedColors: "active", colorScheme: theme });
    });

    test("bars, ticks and skeletons stay visible", async ({ page }) => {
      await open(page, gallery);
      const invisible = await page.evaluate(() => {
        const paper = getComputedStyle(document.body).backgroundColor;
        const canvas =
          paper === "rgba(0, 0, 0, 0)"
            ? getComputedStyle(document.documentElement).backgroundColor
            : paper;
        const marks = [
          ...document.querySelectorAll(
            "[data-mark]:not([data-mark=notch], [data-mark=hatch])",
          ),
        ];
        const lost = marks.flatMap((el) => {
          const style = getComputedStyle(el);
          const filled =
            style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
            style.backgroundColor !== canvas;
          const edged =
            style.outlineStyle !== "none" && style.outlineColor !== canvas;
          return filled || edged ? [] : [el.getAttribute("data-mark")!];
        });
        for (const el of document.querySelectorAll(".skeleton"))
          if (getComputedStyle(el).outlineStyle === "none")
            lost.push("skeleton");
        return { count: marks.length, lost: [...new Set(lost)] };
      });
      expect(invisible.count).toBeGreaterThan(10);
      expect(invisible.lost).toEqual([]);
    });

    test("the selected row and the current page are marked", async ({
      page,
    }) => {
      await open(page, gallery);
      const row = page.locator("[data-row]", { hasText: "Review" }).first();
      await row.getByRole("button").click();
      await expect(row).toHaveAttribute("data-selected", "true");
      const stripe = await row.evaluate((el) => {
        const before = getComputedStyle(el, "::before");
        return [
          before.backgroundColor,
          getComputedStyle(document.documentElement).backgroundColor,
        ];
      });
      expect(stripe[0]).not.toBe(stripe[1]);
      expect(stripe[0]).not.toBe("rgba(0, 0, 0, 0)");

      await open(page, "/budgets");
      await expect(
        page
          .getByRole("navigation", { name: "Main" })
          .locator("[data-status=active]"),
      ).toHaveCSS("outline-style", "solid");
    });

    test("charts and swatches keep their colours", async ({ page }) => {
      await open(page, gallery);
      const swatches = await page
        .locator("[data-swatch]")
        .evaluateAll((all) =>
          all.map((el) => getComputedStyle(el).backgroundColor),
        );
      expect(new Set(swatches).size).toBeGreaterThan(3);
      // A chart sits on its own theme's paper, whatever the page was given.
      await open(page, sample);
      const [paper, surface] = await page
        .locator(".chart-frame")
        .first()
        .evaluate((el) => [
          getComputedStyle(el).backgroundColor,
          getComputedStyle(document.documentElement)
            .getPropertyValue("--surface")
            .trim(),
        ]);
      const probe = await page.evaluate((value) => {
        const canvas = document.createElement("canvas").getContext("2d")!;
        canvas.fillStyle = value;
        return canvas.fillStyle as string;
      }, surface!);
      const rgb = probe
        .match(/[0-9a-f]{2}/g)!
        .map((part) => parseInt(part, 16));
      expect(paper).toBe(`rgb(${rgb.join(", ")})`);
    });
  });
}
