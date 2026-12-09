import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Throwaway account for this spec only. It owns no bots and no data; it exists
// solely to open a signed-in shell at a phone viewport. Delete it after running.
//
// Both the email and the password come from the environment so no credential is
// hardcoded in the tree. Set PHONE_CHECK_EMAIL and PHONE_CHECK_PASSWORD before
// running; without them the account test is skipped (the phone-layout tests do
// not need an account).
const ACCOUNT_EMAIL = process.env.PHONE_CHECK_EMAIL;
const ACCOUNT_PASSWORD = process.env.PHONE_CHECK_PASSWORD;
const ACCOUNT_NAME = "Phone Check";

const STORAGE_KEY = "rakazo.showToolActivity";

const viewports = [
  { name: "375", width: 375, height: 667 },
  { name: "390", width: 390, height: 844 },
];

const screenshotsDir = "/tmp/ocelot-ui-build/phone-375";

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    contentType: "image/png",
    body: await page.screenshot({ animations: "disabled", caret: "hide", fullPage: false }),
  });
  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    fullPage: false,
    path: `${screenshotsDir}/${name}.png`,
  });
}

/** True when the page has no horizontal overflow at the current viewport. */
async function expectNoHorizontalOverflow(page: Page, width: number) {
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollWidth ?? 0))
    .toBeLessThanOrEqual(width);
}

/**
 * P9: proves a control actually receives a tap, not just that it has a box on
 * screen. `boundingBox()`/`toBeVisible()` ignore pointer-events and stacking, so a
 * `pointer-events-none` ancestor (the B1 regression) slips past them. A trial click
 * runs the full actionability/hit-testing check, and `elementFromPoint` at the
 * control's centre proves it is the topmost element there.
 */
async function expectReceivesTap(page: Page, testId: string) {
  const control = page.getByTestId(testId);
  await expect(control).toBeVisible();
  const topmost = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit === node || (hit != null && node.contains(hit));
  });
  expect(topmost, `${testId} is covered by another element`).toBe(true);
  await control.click({ trial: true });
}

async function seedToolActivityOn(page: Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) == null) localStorage.setItem(key, "on");
  }, STORAGE_KEY);
}

/**
 * Creates the account through the same auth API the sign-up form uses. Better
 * Auth only trusts the deployment's own origin, so the credential request must
 * carry it as Origin; PHONE_CHECK_ORIGIN overrides it when the box is reached
 * through a different host than the one the API trusts.
 */
async function createAccount(page: Page) {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error("signup needs a baseURL");
  if (!ACCOUNT_EMAIL || !ACCOUNT_PASSWORD) {
    throw new Error("set PHONE_CHECK_EMAIL and PHONE_CHECK_PASSWORD to run the account test");
  }
  const origin = process.env.PHONE_CHECK_ORIGIN || new URL(baseURL).origin;
  const response = await page.request.post("/api/auth/sign-up/email", {
    data: { email: ACCOUNT_EMAIL, password: ACCOUNT_PASSWORD, name: ACCOUNT_NAME },
    headers: { origin },
  });
  if (response.ok()) return;
  // A re-run finds the account already there; sign in to it instead of failing.
  if (response.status() === 422 || response.status() === 400) {
    const signIn = await page.request.post("/api/auth/sign-in/email", {
      data: { email: ACCOUNT_EMAIL, password: ACCOUNT_PASSWORD },
      headers: { origin },
    });
    if (signIn.ok()) return;
    throw new Error(`sign-in ${signIn.status()}: ${await signIn.text()}`);
  }
  throw new Error(`sign-up ${response.status()}: ${await response.text()}`);
}

test.describe.configure({ mode: "serial" });

for (const viewport of viewports) {
  test.describe(`phone ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("sign-in fits the phone without sideways scroll", async ({ page }, testInfo) => {
      await page.goto("/sign-in");
      await expect(page.getByRole("heading", { name: "Sign in to Ocelot" })).toBeVisible();
      await expectNoHorizontalOverflow(page, viewport.width);
      // The email and password fields are on screen, not clipped off to the right.
      const email = page.getByLabel("Email", { exact: true });
      const password = page.getByLabel("Password", { exact: true });
      await expect(email).toBeVisible();
      await expect(password).toBeVisible();
      await expect(email).toBeInViewport();
      await expect(password).toBeInViewport();
      await shot(page, testInfo, `${viewport.name}-signin`);
    });

    test("a thread with the steps disclosure open fits the phone", async ({ page }, testInfo) => {
      await seedToolActivityOn(page);
      await page.goto("/e2e/fixtures/tool-activity.html?view=thread&phase=done");
      await expect(page.getByTestId("message-user-bubble")).toBeVisible();
      const card = page.getByTestId("tool-activity");
      await expect(card).toHaveCount(1);
      // The disclosure's own trigger, not the nested per-step note toggle inside it.
      const trigger = card
        .locator('[data-slot="collapsible-trigger"]')
        .filter({ hasText: /Done/ })
        .first();
      // The steps disclosure is open: the trigger says "Done · N steps" plus a timer.
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(trigger).toContainText(/Done\s*·?\s*8 steps/);
      // The timer (duration) is part of the trigger and visible.
      await expect(trigger).toContainText(/\d/);
      await expectNoHorizontalOverflow(page, viewport.width);
      // The trigger, the step rows and the timer all sit inside the viewport.
      await expect(trigger).toBeInViewport();
      const rows = page.getByTestId("tool-rows");
      await expect(rows).toBeVisible();
      await expect(rows).toBeInViewport();
      const firstRow = rows.locator("> div").first();
      await expect(firstRow).toBeInViewport();
      // The disclosure never scrolls the step rows sideways.
      await expect
        .poll(() => rows.evaluate((node) => node.scrollWidth - node.clientWidth))
        .toBeLessThanOrEqual(1);
      await shot(page, testInfo, `${viewport.name}-thread-steps`);
    });
  });
}

/**
 * A fresh throwaway account has no model connection and no computer. The dock
 * and full computer views need a live, running computer, which this spec must
 * not provision (no DB/schema, no model wiring). Drive the states that actually
 * exist and record exactly which surfaces were live versus which the account
 * cannot reach, rather than claiming a live-screen screenshot we did not take.
 */
test("signed-in phone surfaces fit the phone (state recorded)", async ({ page }, testInfo) => {
  test.skip(
    !ACCOUNT_EMAIL || !ACCOUNT_PASSWORD,
    "set PHONE_CHECK_EMAIL and PHONE_CHECK_PASSWORD to run the signed-in phone check",
  );
  await page.setViewportSize({ width: 375, height: 667 });
  await createAccount(page);
  await page.goto("/");
  await page.waitForURL(/\/(onboarding|app)/, { timeout: 30_000 });

  // A brand-new account stops at "Connect a model" unless the deployment seeds a
  // connection; skip past onboarding only when a skip is offered.
  const skip = page.getByRole("button", { name: "Skip", exact: true });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  const shell = page.getByTestId("shell-root");
  const reachedShell = await shell
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);

  const surfaces: string[] = [];
  if (!reachedShell) {
    const modelStep = page.getByRole("heading", { name: "Connect a model", exact: true });
    await expect(modelStep).toBeVisible();
    await expectNoHorizontalOverflow(page, 375);
    await shot(page, testInfo, "375-onboarding");
    surfaces.push("signed-in shell: not reached (account stops at 'Connect a model')");
    surfaces.push("dock/full: not testable (no live computer for a throwaway account)");
    testInfo.annotations.push({
      type: "phone-computer-surfaces",
      description: surfaces.join("; "),
    });
    return;
  }

  await expectNoHorizontalOverflow(page, 375);
  await shot(page, testInfo, "375-shell");

  // An idle computer row is the reachable computer surface for a fresh account.
  const preview = page.getByTestId("computer-preview");
  const dock = page.getByTestId("computer-overlay");
  if (await preview.count()) {
    surfaces.push(`computer-preview state=${await preview.first().getAttribute("data-state")}`);
    await expect(preview.first()).toBeVisible();
    await shot(page, testInfo, "375-computer-preview");
  }
  // If a live screen ever is mounted for this account, assert the dock chrome
  // (header actions + iframe) fits the phone; otherwise record it as stopped.
  if (await dock.count()) {
    const variant = await page
      .getByTestId("computer-overlay-entry")
      .evaluate((node) => (node.className.includes("contents") ? "full" : "dock"));
    surfaces.push(`computer-overlay variant=${variant} (live)`);
    await expectNoHorizontalOverflow(page, 375);
    const chrome = page.getByTestId("computer-chrome");
    await expect(chrome).toBeVisible();
    const chromeBox = await chrome.boundingBox();
    expect(chromeBox?.width ?? 0).toBeLessThanOrEqual(375);
    // Primary header actions are thumb-sized on the phone AND actually receive a
    // tap: a bounding box alone does not prove a pointer-events ancestor is intact.
    for (const testId of [
      "computer-overlay-close",
      "computer-overlay-minimize",
      "computer-overlay-open-full",
    ]) {
      const action = page.getByTestId(testId);
      if (await action.count()) {
        const box = await action.boundingBox();
        if (box) expect(box.height).toBeGreaterThanOrEqual(40);
        await expectReceivesTap(page, testId);
      }
    }
    // The screen keeps its aspect ratio with no sideways scroll.
    const viewportBox = await page.getByTestId("computer-viewport").boundingBox();
    expect(viewportBox ? viewportBox.width : 0).toBeLessThanOrEqual(375);
    await shot(page, testInfo, `375-${variant}`);
  } else {
    surfaces.push("computer-overlay not mounted (no live computer for this account)");
  }
  testInfo.annotations.push({
    type: "phone-computer-surfaces",
    description: surfaces.join("; "),
  });
});
