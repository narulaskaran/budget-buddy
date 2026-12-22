// Full-page pictures for people to judge, written to test-results/screenshots.
import {
  test,
  expect,
  open,
  settled,
  gallery,
  sample,
  waitForTransitions,
} from "./support/app.ts";

const pages = [
  { name: "shell", path: "/transactions" },
  { name: "overview", path: sample },
  { name: "gallery", path: gallery },
];
const looks = [
  { name: "dark", theme: "dark", width: 1440, height: 900 },
  { name: "light", theme: "light", width: 1440, height: 900 },
  { name: "phone-dark", theme: "dark", width: 390, height: 844 },
  { name: "phone-light", theme: "light", width: 390, height: 844 },
] as const;

for (const look of looks) {
  test.describe(look.name, () => {
    test.use({
      colorScheme: look.theme,
      viewport: { width: look.width, height: look.height },
      hasTouch: look.width < 768,
      isMobile: look.width < 768,
      // Still pictures: nothing caught halfway.
      contextOptions: { reducedMotion: "reduce" },
    });

    for (const { name, path } of pages) {
      test(`picture of ${name}`, async ({ page }) => {
        await open(page, path);
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          look.theme,
        );
        // Grow the window to the page, so the sidebar and tab bar sit where
        // they would on a screen that tall.
        const height = await page.evaluate(
          () => document.documentElement.scrollHeight,
        );
        await page.setViewportSize({
          width: look.width,
          height: Math.max(height, look.height),
        });
        await waitForTransitions(page);
        await settled(page);
        await page.screenshot({
          path: `test-results/screenshots/${name}-${look.name}.png`,
        });
      });
    }
  });
}
