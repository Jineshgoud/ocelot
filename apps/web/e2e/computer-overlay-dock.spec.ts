import { expect, test } from "@playwright/test";

/**
 * B1 regression (fix round 3): in dock mode the outer entry wrapper is
 * `pointer-events-none` (it floats over the chat). `pointer-events` is inherited, so
 * unless the inner overlay re-enables it, every dock header control passes a mouse
 * click straight through to the transcript underneath — the dock becomes a mouse
 * dead-end and only Escape works.
 *
 * jsdom `fireEvent` clicks cannot catch this: they skip hit-testing entirely. These
 * assertions use real Chromium: `click({ trial: true })` runs the full actionability
 * check (visible, stable, receives events, enabled) and fails when the element at the
 * target's centre is not the target — exactly the pointer-events regression — and
 * `elementFromPoint` proves the topmost element at each control's centre is the
 * control, not the transcript.
 */
test("every dock header control receives a real mouse click", async ({ page }) => {
  await page.goto("/e2e/fixtures/computer-overlay-dock.html");

  const entry = page.getByTestId("computer-overlay-entry");
  await expect(entry).toBeVisible();
  // The dock (not the full view) is what this fixture mounts.
  await expect(entry).toHaveClass(/absolute/);

  const controls = [
    "computer-overlay-open-full",
    "computer-overlay-minimize",
    "computer-overlay-close",
  ];

  for (const testId of controls) {
    const control = page.getByTestId(testId);
    await expect(control).toBeVisible();

    // Hit-testing: the element at the button's centre must be the button itself.
    const topmostIsControl = await control.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit === node || (hit != null && node.contains(hit));
    });
    expect(topmostIsControl, `${testId} is covered by another element`).toBe(true);

    // Actionability: a trial click fails when the button does not receive the event.
    await control.click({ trial: true });
  }
});

/**
 * P9: the phone viewport spec's `boundingBox()` checks cannot catch a
 * pointer-events regression (B1), and its dock/full branch does not run for a
 * throwaway account (it stops at onboarding). So the hit-target check runs here,
 * at a real phone viewport, against the real dock: every header control must be
 * the topmost element at its centre and accept a trial click.
 */
test.describe("at a phone viewport", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("every dock header control receives a real tap on a phone", async ({ page }) => {
    await page.goto("/e2e/fixtures/computer-overlay-dock.html");
    const entry = page.getByTestId("computer-overlay-entry");
    await expect(entry).toBeVisible();
    await expect(entry).toHaveClass(/absolute/);

    for (const testId of [
      "computer-overlay-open-full",
      "computer-overlay-minimize",
      "computer-overlay-close",
    ]) {
      const control = page.getByTestId(testId);
      await expect(control).toBeVisible();
      const topmostIsControl = await control.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit === node || (hit != null && node.contains(hit));
      });
      expect(topmostIsControl, `${testId} is covered by another element`).toBe(true);
      await control.click({ trial: true });
    }
  });
});

test("clicking the dock header controls drives the dock", async ({ page }) => {
  await page.goto("/e2e/fixtures/computer-overlay-dock.html");
  await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);

  // Open full view: the overlay leaves the dock and becomes the fixed full view.
  await page.getByTestId("computer-overlay-open-full").click();
  await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/contents/);
  // Minimize from full steps back down to the dock (still the same real click path).
  await page.getByTestId("computer-overlay-minimize").click();
  await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);
  // Close from the dock closes it.
  await page.getByTestId("computer-overlay-close").click();
  await expect(page.getByTestId("dock-closed")).toBeVisible();
});
