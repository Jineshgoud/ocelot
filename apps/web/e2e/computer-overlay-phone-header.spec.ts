import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * A (fix round 4c): at 375px the dock header squeezed the title to "T." and rendered label-hidden
 * buttons as empty pills. The header now shows an icon on every control below 480px (aria-label and
 * title carry the name), and the title keeps a readable floor without the header overflowing.
 *
 * jsdom cannot prove any of this: a passing `boundingBox()` says nothing about an empty pill, and
 * an overflow or a covered control is invisible to `fireEvent`. These assertions run in real
 * Chromium against the real overlay, in the WORST-CASE header state (a live run with control held,
 * so Stop, Hand back control, Teach, Open full view, Minimize and Close are all mounted) and in the
 * idle state.
 */

// Every header control in each state, keyed by the accessible name it must carry.
const worstCaseControls = [
  "Stop",
  "Hand back control",
  "Teach a task",
  "Open full view",
  "Minimize",
  "Close computer",
] as const;
const idleControls = ["Teach a task", "Open full view", "Minimize", "Close computer"] as const;

async function headerMetrics(page: Page) {
  return page.evaluate(() => {
    const chrome = document.querySelector<HTMLElement>('[data-testid="computer-chrome"]');
    if (!chrome) throw new Error("no header");
    const title = chrome.querySelector<HTMLElement>('span[dir="auto"]');
    if (!title) throw new Error("no title");
    return {
      overflow: chrome.scrollWidth > chrome.clientWidth,
      scrollWidth: chrome.scrollWidth,
      clientWidth: chrome.clientWidth,
      titleWidth: title.getBoundingClientRect().width,
      titleText: (title.textContent ?? "").trim(),
    };
  });
}

// Proves a control is a real, tappable target: at least 32x32, its centre hit-tests to itself (not
// a covering sibling), and Playwright's trial tap passes the full actionability check.
async function expectTappable(page: Page, name: string) {
  const control = page.getByRole("button", { name, exact: true });
  await expect(control, `${name} is not a single button by its accessible name`).toHaveCount(1);
  await expect(control).toBeVisible();

  const box = await control.boundingBox();
  expect(box, `${name} has no bounding box`).not.toBeNull();
  expect(box!.width, `${name} is narrower than 32px`).toBeGreaterThanOrEqual(32);
  expect(box!.height, `${name} is shorter than 32px`).toBeGreaterThanOrEqual(32);

  const topmostIsControl = await control.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === node || (hit != null && node.contains(hit));
  });
  expect(topmostIsControl, `${name} is covered by another element`).toBe(true);

  // The sub-480px button must still show a glyph (or the teach dot), never an empty pill.
  const showsMark = await control.evaluate(
    (node) =>
      Boolean(node.querySelector("svg")) ||
      [...node.querySelectorAll("span[aria-hidden]")].some(
        (span) => span.getBoundingClientRect().width > 0,
      ),
  );
  expect(showsMark, `${name} is an empty pill below 480px`).toBe(true);

  await control.click({ trial: true });
}

test.describe("phone dock header at 375x667", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("worst case (live run, control held): every control is tappable and the title survives", async ({
    page,
  }) => {
    await page.goto("/e2e/fixtures/computer-overlay-dock.html?control=1");
    await expect(page.getByTestId("computer-chrome")).toBeVisible();

    for (const name of worstCaseControls) await expectTappable(page, name);

    const metrics = await headerMetrics(page);
    expect(
      metrics.overflow,
      `header overflows: ${metrics.scrollWidth} > ${metrics.clientWidth}`,
    ).toBe(false);
    // The original bug truncated "Team Computer" to "T.". A real character, not a sliver.
    expect(metrics.titleText.length, `title reduced to "${metrics.titleText}"`).toBeGreaterThan(2);
    expect(metrics.titleWidth, `title only ${metrics.titleWidth}px wide`).toBeGreaterThanOrEqual(
      80,
    );

    await page.getByTestId("computer-chrome").screenshot({
      path: "test-results/computer-overlay-phone-header-worst.png",
    });
  });

  test("idle: every control is tappable and the title is not truncated to a sliver", async ({
    page,
  }) => {
    await page.goto("/e2e/fixtures/computer-overlay-dock.html");
    await expect(page.getByTestId("computer-chrome")).toBeVisible();

    for (const name of idleControls) await expectTappable(page, name);
    // Neither run-state control belongs to the idle header.
    await expect(page.getByTestId("computer-overlay-stop")).toHaveCount(0);
    await expect(page.getByTestId("computer-overlay-take-control")).toHaveCount(0);

    const metrics = await headerMetrics(page);
    expect(metrics.overflow).toBe(false);
    expect(metrics.titleText).toBe("Team Computer");
    expect(metrics.titleWidth).toBeGreaterThanOrEqual(80);

    await page.getByTestId("computer-chrome").screenshot({
      path: "test-results/computer-overlay-phone-header-idle.png",
    });
  });

  test("real clicks on the non-destructive controls drive the dock", async ({ page }) => {
    await page.goto("/e2e/fixtures/computer-overlay-dock.html?control=1");
    await expect(page.getByRole("button", { name: "Open full view", exact: true })).toBeVisible();

    // Open full view: dock → full (the entry wrapper drops its absolute positioning).
    await page.getByRole("button", { name: "Open full view", exact: true }).click();
    await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/contents/);

    // Minimize now reads as a real tap from the full view back down to the dock.
    await page.getByRole("button", { name: "Minimize", exact: true }).click();
    await expect(page.getByTestId("computer-overlay-entry")).toHaveClass(/absolute/);
  });
});

test.describe("desktop dock header at 1280px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("labels stay visible and the title keeps its room", async ({ page }) => {
    await page.goto("/e2e/fixtures/computer-overlay-dock.html?control=1");
    await expect(page.getByTestId("computer-chrome")).toBeVisible();

    // At desktop width each control shows its text label (today's behaviour, unchanged).
    for (const [name, label] of [
      ["Stop", "Stop"],
      ["Hand back control", "Hand back control"],
      ["Teach a task", "Teach a task"],
      ["Open full view", "Open full view"],
    ] as const) {
      const control = page.getByRole("button", { name, exact: true });
      await expect(control).toContainText(label);
    }

    const metrics = await headerMetrics(page);
    expect(metrics.overflow).toBe(false);
    expect(metrics.titleText).toBe("Working — screen live");
    expect(metrics.titleWidth).toBeGreaterThan(120);
  });
});
