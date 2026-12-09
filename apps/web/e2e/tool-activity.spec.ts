import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot } from "./helpers";

const fixture = "/e2e/fixtures/tool-activity.html";
const REPLY_TEXT = "Tuesday at 2 pm is free.";
const NOTE_TEXT = "Anna is free all Tuesday afternoon.";
const STORAGE_KEY = "rakazo.showToolActivity";

const viewports = [
  { name: "desktop-1440x900", width: 1440, height: 900 },
  { name: "mobile-390x844", width: 390, height: 844 },
];

/** The cards' own disclosure trigger, never the nested per-step note toggle. */
function cardTrigger(card: import("@playwright/test").Locator) {
  return card.locator(
    '[data-slot="collapsible-trigger"]:not([data-testid="tool-step-note-toggle"])',
  );
}

async function openThread(page: Page, phase: "live" | "done") {
  await page.goto(`${fixture}?view=thread&phase=${phase}`);
  await expect(page.getByTestId("message-user-bubble")).toBeVisible();
}

/**
 * Tool activity shows by default (only a saved "off" hides it), so the tests that
 * want the cards visible save "on" explicitly. The hiding path is exercised by
 * saving "off" below.
 */
async function seedToolActivityOn(page: Page) {
  await page.addInitScript((key) => {
    localStorage.setItem(key, "on");
  }, STORAGE_KEY);
}

async function setToggle(page: Page, on: boolean) {
  await page.goto(`${fixture}?view=settings`);
  const settings = page.getByTestId("user-settings");
  await expect(settings).toBeVisible();
  const toggle = settings.getByTestId("tool-activity-toggle");
  await expect(toggle).toBeVisible();
  // The switch reflects the saved value before we flip it.
  if (on) await expect(toggle).not.toBeChecked();
  else await expect(toggle).toBeChecked();
  await toggle.click();
  if (on) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))
    .toBe(on ? "on" : "off");
  await toggle.scrollIntoViewIfNeeded();
}

test("tool activity shows for live and finished runs when the user turned it on", async ({
  page,
}, testInfo) => {
  await seedToolActivityOn(page);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);

    await openThread(page, "live");
    const liveLine = page.getByTestId("tool-activity-line");
    await expect(liveLine).toHaveCount(1);
    await expect(page.getByTestId("message-bot-bubble")).toHaveCount(0);
    const liveCard = page.getByTestId("tool-activity");
    await expect(cardTrigger(liveCard)).toHaveAttribute("aria-expanded", "true");
    // A live header reads "Thinking <elapsed> · 8 steps" (the timer ticks between the
    // label and the count, so match loosely past the running duration).
    await expect(cardTrigger(liveCard)).toContainText(/Thinking.*8 steps/);
    await expect(page.getByTestId("tool-rows-hidden")).toHaveText("+2 earlier steps");
    await expect(page.getByTestId("tool-rows")).not.toContainText("Open calendar");
    await expect(page.getByTestId("tool-rows")).toContainText("Check conflicts");
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", viewport.width);
    await captureScreenshot(page, testInfo, `default-live-${viewport.name}`);

    await cardTrigger(liveCard).click();
    await expect(cardTrigger(liveCard)).toHaveAttribute("aria-expanded", "false");

    await openThread(page, "done");
    await expect(page.getByTestId("message-bot-bubble")).toContainText(REPLY_TEXT);
    const doneCard = page.getByTestId("tool-activity");
    await expect(doneCard).toHaveCount(1);
    // The latest completed run stays open, so the done card expands on its own.
    await expect(cardTrigger(doneCard)).toHaveAttribute("aria-expanded", "true");
    // The done header is "Done · 8 steps 12s": no `·` separates the duration today.
    await expect(cardTrigger(doneCard)).toContainText(/Done\s*·\s*8 steps\s*12s/);
    await expect(page.getByTestId("tool-rows-hidden")).toHaveCount(0);
    await expect(page.getByTestId("tool-rows")).toContainText("Open calendar");
    await expect(page.getByTestId("tool-rows")).toContainText("Check conflicts");
    // The note is DOM-resident but visually hidden while its own toggle is collapsed:
    // `CollapsibleContent hiddenUntilFound` keeps it mounted as hidden="until-found".
    const note = page.getByTestId("tool-step-note");
    await expect(note).toHaveCount(1);
    await expect(note).toBeHidden();
    await captureScreenshot(page, testInfo, `default-done-open-${viewport.name}`);

    // Clicking the per-step note toggle reveals the note text (it sits behind it now).
    const noteToggle = page.getByTestId("tool-step-note-toggle");
    await expect(noteToggle).toHaveCount(1);
    await noteToggle.click();
    await expect(note).toBeVisible();
    await expect(note).toHaveText(NOTE_TEXT);

    // Collapsing the card hides the rows again, but the note stays DOM-resident (hidden).
    await cardTrigger(doneCard).click();
    await expect(cardTrigger(doneCard)).toHaveAttribute("aria-expanded", "false");
    await expect(note).toHaveCount(1);
    await expect(note).toBeHidden();
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", viewport.width);
    await captureScreenshot(page, testInfo, `default-done-expanded-${viewport.name}`);
  }
});

test("a saved 'off' hides tool activity and the settings toggle restores it", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // Saving "off" is the only way to hide the cards now that they show by default.
  // Set it once on the origin (an addInitScript would rewrite "off" after the toggle
  // turns it back on); same-origin navigations then keep the saved value.
  await page.goto(`${fixture}?view=settings`);
  await page.evaluate((key) => localStorage.setItem(key, "off"), STORAGE_KEY);
  await page.goto(`${fixture}?view=settings`);
  const settings = page.getByTestId("user-settings");
  await expect(settings).toBeVisible();
  const offToggle = settings.getByTestId("tool-activity-toggle");
  await expect(offToggle).toBeVisible();
  // A saved "off" shows the switch off (tool activity hidden).
  await expect(offToggle).not.toBeChecked();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))
    .toBe("off");
  await offToggle.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "settings-tool-activity-off");

  await openThread(page, "done");
  await expect(page.getByTestId("message-bot-bubble")).toHaveText(REPLY_TEXT);
  await expect(page.getByTestId("tool-activity")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "off-done");

  await openThread(page, "live");
  await expect(page.getByTestId("tool-activity")).toHaveCount(0);
  await expect(page.getByTestId("tool-activity-line")).toHaveCount(0);
  await expect(page.getByTestId("message-bot-bubble")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "off-live");

  await setToggle(page, true);
  await captureScreenshot(page, testInfo, "settings-tool-activity-on");

  await openThread(page, "done");
  await expect(page.getByTestId("tool-activity")).toHaveCount(1);
  await expect(cardTrigger(page.getByTestId("tool-activity"))).toContainText(/Done\s*·\s*8 steps/);
  await captureScreenshot(page, testInfo, "on-again-done");
});
