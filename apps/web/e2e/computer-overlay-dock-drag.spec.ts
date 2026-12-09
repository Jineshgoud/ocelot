import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * Item B (fix round 4c): the docked computer can be resized by dragging the grip on its top edge
 * — by mouse on desktop and by finger on a phone. jsdom cannot prove a real pointer drag, hit
 * areas or touch-action, so these run in real Chromium against the real overlay.
 *
 * Covered:
 * - desktop mouse drag grows the dock by ~the drag delta and the transcript's reserved bottom
 *   padding follows;
 * - phone touch drag (CDP Input.dispatchTouchEvent) does the same at 375×667;
 * - clamping at the 200px minimum and at 55% of the viewport height;
 * - no iframe remount (the frame node is stamped before the drag and must survive it);
 * - the transcript's scroll position does not move during the drag;
 * - a drag keeps the full→dock→closed→dock variant flips working.
 */

const ENTRY = '[data-testid="computer-overlay-entry"]';
const GRIP = '[data-testid="computer-overlay-dock-grip"]';

async function entryHeight(page: Page) {
  return page.locator(ENTRY).evaluate((node) => node.getBoundingClientRect().height);
}

async function transcriptPaddingBottom(page: Page) {
  return page
    .getByTestId("transcript-layer")
    .evaluate((node) => Number.parseFloat(getComputedStyle(node).paddingBottom) || 0);
}

async function gripBox(page: Page) {
  const box = await page.locator(GRIP).boundingBox();
  if (!box) throw new Error("no dock grip");
  return box;
}

// Stamp the mounted frame node in-page, so identity can be checked after the drag without relying
// on ElementHandle equality (Playwright compares handles by wrapper).
async function stampScreen(page: Page) {
  await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>(
      '[data-testid="computer-overlay"] iframe',
    );
    if (!frame) throw new Error("no screen frame");
    (frame as HTMLIFrameElement & { __stamped?: true }).__stamped = true;
  });
}

async function screenStillStamped(page: Page) {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>(
      '[data-testid="computer-overlay"] iframe',
    );
    return Boolean((frame as (HTMLIFrameElement & { __stamped?: true }) | null)?.__stamped);
  });
}

// Drag the grip's centre by (dx, dy) with the mouse, in small steps so pointermove fires often.
async function mouseDrag(page: Page, dx: number, dy: number) {
  const box = await gripBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(cx + (dx * i) / steps, cy + (dy * i) / steps);
  }
  await page.mouse.up();
}

// Drag with a real touch pointer via CDP (page.touchscreen has no drag).
async function touchDrag(page: Page, dx: number, dy: number) {
  const box = await gripBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touchPoint = (x: number, y: number) => [{ x, y, radiusX: 2, radiusY: 2, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: touchPoint(cx, cy),
  });
  const steps = 12;
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: touchPoint(cx + (dx * i) / steps, cy + (dy * i) / steps),
    });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("desktop mouse drag grows the dock and the transcript padding follows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/e2e/fixtures/computer-overlay-dock.html?live=1");
  await expect(page.locator(ENTRY)).toHaveClass(/absolute/);

  const before = await entryHeight(page);
  const paddingBefore = await transcriptPaddingBottom(page);
  await stampScreen(page);

  // Scroll the transcript and snapshot its position; the drag must not move it.
  await page.getByTestId("transcript-layer").evaluate((node) => {
    node.scrollTop = 40;
  });
  const scrollBefore = await page
    .getByTestId("transcript-layer")
    .evaluate((node) => node.scrollTop);

  // Drag the grip UP by 120px: the dock grows by about 120px.
  await mouseDrag(page, 0, -120);
  await expect.poll(() => entryHeight(page)).toBeGreaterThan(before + 100);

  const after = await entryHeight(page);
  expect(after).toBeGreaterThanOrEqual(before + 110);
  expect(after).toBeLessThanOrEqual(before + 160);

  // The transcript's reserved bottom padding follows within a frame.
  await expect.poll(() => transcriptPaddingBottom(page)).toBeGreaterThan(paddingBefore + 80);

  // No remount and no scroll leak.
  expect(await screenStillStamped(page)).toBe(true);
  expect(await page.getByTestId("transcript-layer").evaluate((node) => node.scrollTop)).toBe(
    scrollBefore,
  );

  // Upward past the max clamps at 55% of the viewport height.
  await mouseDrag(page, 0, -1000);
  await expect.poll(() => entryHeight(page)).toBeLessThanOrEqual(0.55 * 800 + 1);
  expect(await entryHeight(page)).toBeGreaterThan(0.55 * 800 - 40);

  // Downward past the minimum clamps at 200px.
  await mouseDrag(page, 0, 1000);
  await expect.poll(() => entryHeight(page)).toBeCloseTo(200, 0);
});

test.describe("at a phone viewport", () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

  test("touch drag on the grip grows the dock and the transcript padding follows", async ({
    page,
  }) => {
    await page.goto("/e2e/fixtures/computer-overlay-dock.html?live=1");
    await expect(page.locator(ENTRY)).toHaveClass(/absolute/);

    const before = await entryHeight(page);
    const paddingBefore = await transcriptPaddingBottom(page);
    await stampScreen(page);

    await page.getByTestId("transcript-layer").evaluate((node) => {
      node.scrollTop = 30;
    });
    const scrollBefore = await page
      .getByTestId("transcript-layer")
      .evaluate((node) => node.scrollTop);

    await touchDrag(page, 0, -120);
    await expect.poll(() => entryHeight(page)).toBeGreaterThan(before + 100);

    const after = await entryHeight(page);
    expect(after).toBeGreaterThanOrEqual(before + 110);
    expect(after).toBeLessThanOrEqual(before + 160);

    await expect.poll(() => transcriptPaddingBottom(page)).toBeGreaterThan(paddingBefore + 80);

    expect(await screenStillStamped(page)).toBe(true);
    expect(await page.getByTestId("transcript-layer").evaluate((node) => node.scrollTop)).toBe(
      scrollBefore,
    );

    // Clamp at 55% of 667px (~367px) upward, 200px downward.
    const maxHeight = 0.55 * 667;
    await touchDrag(page, 0, -1000);
    await expect.poll(() => entryHeight(page)).toBeLessThanOrEqual(maxHeight + 1);
    await touchDrag(page, 0, 1000);
    await expect.poll(() => entryHeight(page)).toBeCloseTo(200, 0);
  });
});

test("a drag keeps the full → dock → closed → dock flips working", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/e2e/fixtures/computer-overlay-dock.html");
  await expect(page.locator(ENTRY)).toHaveClass(/absolute/);

  // Resize first, then flip through every variant.
  await mouseDrag(page, 0, -100);
  await expect.poll(() => entryHeight(page)).toBeGreaterThan(250);

  await page.getByTestId("computer-overlay-open-full").click();
  await expect(page.locator(ENTRY)).toHaveClass(/contents/);
  // The resize grip is dock-only: it must not render in the full view.
  await expect(page.getByTestId("computer-overlay-dock-grip")).toHaveCount(0);

  await page.getByTestId("computer-overlay-minimize").click();
  await expect(page.locator(ENTRY)).toHaveClass(/absolute/);
  await expect(page.locator(GRIP)).toBeVisible();

  await page.getByTestId("computer-overlay-minimize").click();
  await expect(page.getByTestId("dock-closed")).toBeVisible();
});

test("the grip sits above the header and does not cover its controls", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/e2e/fixtures/computer-overlay-dock.html");
  await expect(page.locator(ENTRY)).toHaveClass(/absolute/);

  const grip = await gripBox(page);
  // Grip is at least 16px tall (Astra Q2: 16-24px hit area).
  expect(grip.height).toBeGreaterThanOrEqual(16);
  expect(grip.height).toBeLessThanOrEqual(24);

  for (const testId of [
    "computer-overlay-open-full",
    "computer-overlay-minimize",
    "computer-overlay-close",
  ]) {
    const control = page.getByTestId(testId);
    const topmostIsControl = await control.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit === node || (hit != null && node.contains(hit));
    });
    expect(topmostIsControl, `${testId} is covered by the grip`).toBe(true);
    await control.click({ trial: true });
  }

  // The grip is the topmost element at its own centre, and a trial click hits it.
  const gripTopmost = await page.locator(GRIP).evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit === node || (hit != null && node.contains(hit));
  });
  expect(gripTopmost).toBe(true);
  await page.locator(GRIP).click({ trial: true });
});
