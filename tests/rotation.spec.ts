import { expect, test } from "@playwright/test";

/* Rotating to the spread unmounts the contents sheet without a `close` event;
   the book must not go on believing a modal is open (its keys would be dead). */
for (const sheet of [false, true]) {
  test(`arrow keys turn pages after rotating to landscape, sheet ${sheet ? "open" : "closed"}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/resume/", { waitUntil: "networkidle" });
    if (sheet) {
      await page.locator('[aria-haspopup="dialog"].folio-link').evaluateAll((els) => {
        (els.find((el) => !el.closest("[inert]")) as HTMLElement).click();
      });
      await expect(page.locator("dialog.contents-sheet")).toBeVisible();
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator("dialog.contents-sheet")).toHaveCount(0);
    const before = page.url();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => page.url()).not.toBe(before);
  });
}
