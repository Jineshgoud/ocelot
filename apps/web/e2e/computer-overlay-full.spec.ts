import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * Item 12 (fix round 4b): in FULL view the Minimize button must be reachable by mouse, both the
 * one inside the header (layer A: hardened with `relative z-10 pointer-events-auto`) and the
 * floating fallback that Shell mounts as a sibling of the overlay (layer B: fixed + z-50, immune
 * to visualViewport geometry and any live DOM element covering the header).
 *
 * jsdom `fireEvent` clicks cannot catch a covered control (they skip hit-testing), so these use
 * real Chromium: `elementFromPoint` proves the topmost element at a control's centre is the
 * control, and `click({ trial: true })` runs the full actionability check.
 *
 * LIMIT (Astra Q3): the fixture mounts no real Shell siblings, so a passing spec cannot rule out
 * an unknown live element covering the header — that is why layer (B) exists, and the live
 * elementFromPoint probe is still owed in the parent's live re-check.
 */

async function topmost(testId: string, page: Page) {
  const control = page.getByTestId(testId);
  await expect(control).toBeVisible();
  const isTop = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit === node || (hit != null && node.contains(hit));
  });
  expect(isTop, `${testId} is covered by another element`).toBe(true);
  return control;
}

// Stamps the mounted frame node in-page, so identity can be checked after the variant flips
// without relying on ElementHandle object equality (Playwright compares handles by wrapper).
async function stampScreen(page: Page) {
  return page.evaluate(() => {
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

// B1: the topmost element at a control's centre. Returns the elementFromPoint chain so a failure
// names exactly what covered the control.
async function hitAt(testId: string, page: Page) {
  const el = page.getByTestId(testId);
  await expect(el).toBeVisible();
  return el.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const hit = document.elementFromPoint(cx, cy) as HTMLElement | null;
    const chain: string[] = [];
    let cur: HTMLElement | null = hit;
    while (cur && chain.length < 4) {
      chain.push(
        `${cur.tagName.toLowerCase()}${cur.getAttribute("data-testid") ? `#${cur.getAttribute("data-testid")}` : ""}${cur.getAttribute("aria-label") ? `[${cur.getAttribute("aria-label")}]` : ""}`,
      );
      cur = cur.parentElement;
    }
    return { hit: chain.join(" < ") };
  });
}

for (const width of [1280, 375] as const) {
  test.describe(`full view at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 375 ? 667 : 800 } });

    test("the in-header Minimize receives a real click and steps full → dock", async ({ page }) => {
      await page.goto("/e2e/fixtures/computer-overlay-full.html");
      await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/contents/);

      await stampScreen(page);

      const minimize = await topmost("computer-overlay-minimize", page);
      await minimize.click({ trial: true });
      await minimize.click();
      await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);

      // The screen frame is the SAME node before and after: no re-parent, no reload.
      expect(await screenStillStamped(page)).toBe(true);
    });

    test("the floating fallback Minimize receives a real click and steps full → dock", async ({
      page,
    }) => {
      await page.goto("/e2e/fixtures/computer-overlay-full.html");
      await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/contents/);

      await stampScreen(page);

      const fallback = await topmost("computer-full-minimize-fallback", page);
      await fallback.click({ trial: true });
      await fallback.click();
      await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);

      expect(await screenStillStamped(page)).toBe(true);
      // The fallback is only for full view.
      await expect(page.getByTestId("computer-full-minimize-fallback")).toHaveCount(0);
    });
  });
}

// B1 regression: the floating fallback must NOT cover the composer's Send/Stop in full view. The
// composer paints above the full-view overlay (both z-30, composer later in DOM), so at bottom-3
// the 44px fallback sat exactly on top of the 32px Send button (and Stop beside it). At bottom-24
// it clears the composer band. Both widths, idle + running, plus the ?nofallback control.
for (const width of [1280, 375] as const) {
  test.describe(`fallback clears the composer at ${width}px (B1)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 667 : 800 } });

    test("Send centre in full view hits Send, not the fallback", async ({ page }) => {
      await page.goto("/e2e/fixtures/computer-overlay-full.html");
      await expect(page.getByTestId("computer-full-minimize-fallback")).toBeVisible();
      const send = await hitAt("probe-send", page);
      expect(send.hit, `Send centre at ${width}px is covered: ${send.hit}`).toContain(
        "probe-send",
      );
    });

    test("Send centre with the fallback OFF is Send (control)", async ({ page }) => {
      await page.goto("/e2e/fixtures/computer-overlay-full.html?nofallback=1");
      await expect(page.getByTestId("computer-full-minimize-fallback")).toHaveCount(0);
      const send = await hitAt("probe-send", page);
      expect(send.hit).toContain("probe-send");
    });

    test("Stop centre while running hits Stop, not the fallback", async ({ page }) => {
      await page.goto("/e2e/fixtures/computer-overlay-full.html?running=1");
      await expect(page.getByTestId("computer-full-minimize-fallback")).toBeVisible();
      const stop = await hitAt("probe-stop", page);
      expect(stop.hit, `Stop centre at ${width}px is covered: ${stop.hit}`).toContain(
        "probe-stop",
      );
      const send = await hitAt("probe-send", page);
      expect(send.hit, `Send centre while running at ${width}px is covered: ${send.hit}`).toContain(
        "probe-send",
      );
    });
  });
}

test("the fallback is not rendered in dock view", async ({ page }) => {
  await page.goto("/e2e/fixtures/computer-overlay-full.html");
  await page.getByTestId("computer-overlay-minimize").click();
  await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);
  await expect(page.getByTestId("computer-full-minimize-fallback")).toHaveCount(0);
});

test("the fallback is not rendered when the overlay is closed", async ({ page }) => {
  await page.goto("/e2e/fixtures/computer-overlay-full.html");
  await page.getByTestId("computer-overlay-close").click();
  await expect(page.getByTestId("overlay-closed")).toBeVisible();
  await expect(page.getByTestId("computer-full-minimize-fallback")).toHaveCount(0);
});

test("clicking Minimize steps the full view down to the dock without remounting the frame", async ({
  page,
}) => {
  await page.goto("/e2e/fixtures/computer-overlay-full.html");
  await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/contents/);
  // The fixture has no window Escape handler (that lives in useComputerControls, mounted by the
  // real Shell): this drives the same step, on the same node unchanged, and does NOT test Escape.
  await stampScreen(page);
  await page.getByTestId("computer-overlay-minimize").click();
  await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);
  expect(await screenStillStamped(page)).toBe(true);
});
