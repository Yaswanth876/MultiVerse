import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SAMPLE_MP4 = path.resolve("e2e/fixtures/sample.mp4");
const REPLACEMENT_MP4 = path.resolve("e2e/fixtures/replacement.mp4");

async function waitForVideoReady(page: Page): Promise<void> {
  await expect(page.locator("video[src]")).toBeVisible();
  await expect
    .poll(async () => page.locator("video").evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(1);
}

async function getVideoState(page: Page): Promise<{ currentTime: number; paused: boolean; duration: number; src: string }> {
  return page.locator("video").evaluate((v: HTMLVideoElement) => ({
    currentTime: v.currentTime,
    paused: v.paused,
    duration: v.duration,
    src: v.getAttribute("src") ?? "",
  }));
}

test.describe("Watch Party E2E", () => {
  test("host and guest sync, late join, refresh, and video replacement", async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();
    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    try {
      // 1. Host creates room
      await hostPage.goto("/");
      await hostPage.getByRole("button", { name: "Create Room" }).click();
      await hostPage.getByRole("button", { name: "Enter Room" }).click();
      await expect(hostPage).toHaveURL(/\/room\/.+/);
      const roomUrl = hostPage.url();

      await expect(hostPage.getByText("Host", { exact: true })).toBeVisible();
      await expect(hostPage.getByText("Connected", { exact: true })).toBeVisible();
      await expect(hostPage.getByText("1 viewer")).toBeVisible();

      // Verify separate localStorage clientIds between contexts
      const hostClientId = await hostPage.evaluate(() => localStorage.getItem("watch_party_client_id"));

      // 2. Guest joins in isolated context
      await guestPage.goto(roomUrl);
      await expect(guestPage.getByText("Guest", { exact: true })).toBeVisible();
      await expect(guestPage.getByText("Connected", { exact: true })).toBeVisible();
      await expect(guestPage.getByText("2 viewers")).toBeVisible();
      await expect(hostPage.getByText("2 viewers")).toBeVisible();

      const guestClientId = await guestPage.evaluate(() => localStorage.getItem("watch_party_client_id"));
      expect(hostClientId).toBeTruthy();
      expect(guestClientId).toBeTruthy();
      expect(guestClientId).not.toBe(hostClientId);

      // 3. Host uploads MP4; guest sees player without refresh
      await hostPage.locator('input[type="file"]').setInputFiles(SAMPLE_MP4);
      await hostPage.getByRole("button", { name: "Upload MP4" }).click();

      await waitForVideoReady(hostPage);
      await waitForVideoReady(guestPage);

      // Both click "Click to join"
      await hostPage.getByRole("button", { name: "Click to join" }).click();
      await guestPage.getByRole("button", { name: "Click to join" }).click();
      // Allow the 150ms remote-update echo guard to clear on host
      await hostPage.waitForTimeout(250);

      // Verify host has controls and guest does not
      await expect(hostPage.locator("video")).toHaveAttribute("controls", "");
      await expect(guestPage.locator("video")).not.toHaveAttribute("controls", "");

      // 4. Host play, seek, pause reach the guest
      await hostPage.locator("video").evaluate((v: HTMLVideoElement) => v.play());
      await expect.poll(async () => (await getVideoState(guestPage)).paused).toBe(false);

      await hostPage.locator("video").evaluate((v: HTMLVideoElement) => {
        v.currentTime = 2.5;
      });
      await expect
        .poll(async () => Math.abs((await getVideoState(guestPage)).currentTime - 2.5))
        .toBeLessThan(0.8);

      await hostPage.locator("video").evaluate((v: HTMLVideoElement) => v.pause());
      await expect.poll(async () => (await getVideoState(guestPage)).paused).toBe(true);

      // 5. Guest controls do not affect the room
      const hostBeforeGuestAttempt = await getVideoState(hostPage);
      await guestPage.locator("video").evaluate(async (v: HTMLVideoElement) => {
        v.currentTime = 4.2;
        await v.play();
      });
      await hostPage.waitForTimeout(400);
      const hostAfterGuestAttempt = await getVideoState(hostPage);
      expect(hostAfterGuestAttempt.paused).toBe(true);
      expect(Math.abs(hostAfterGuestAttempt.currentTime - hostBeforeGuestAttempt.currentTime)).toBeLessThan(0.2);

      // 6. Late joiner starts near the host position
      await hostPage.locator("video").evaluate(async (v: HTMLVideoElement) => {
        v.currentTime = 1.5;
        await v.play();
      });
      await hostPage.waitForTimeout(300);

      const lateContext = await browser.newContext();
      const latePage = await lateContext.newPage();
      try {
        await latePage.goto(roomUrl);
        await waitForVideoReady(latePage);
        await latePage.getByRole("button", { name: "Click to join" }).click();

        await expect.poll(async () => (await getVideoState(latePage)).paused).toBe(false);
        const hostState = await getVideoState(hostPage);
        const lateState = await getVideoState(latePage);
        expect(Math.abs(lateState.currentTime - hostState.currentTime)).toBeLessThan(1.0);
      } finally {
        await lateContext.close();
      }

      // 7. Guest refresh resumes near host position
      await hostPage.locator("video").evaluate((v: HTMLVideoElement) => {
        v.pause();
        v.currentTime = 3.2;
      });
      await hostPage.waitForTimeout(300);

      await guestPage.reload();
      await waitForVideoReady(guestPage);
      await guestPage.getByRole("button", { name: "Click to join" }).click();

      await expect.poll(async () => (await getVideoState(guestPage)).paused).toBe(true);
      await expect
        .poll(async () => Math.abs((await getVideoState(guestPage)).currentTime - 3.2))
        .toBeLessThan(0.6);

      // 8. Host replaces video; guest updates without refresh and resets to paused at 0
      const previousGuestSrc = (await getVideoState(guestPage)).src;
      await hostPage.locator('input[type="file"]').setInputFiles(REPLACEMENT_MP4);
      await hostPage.getByRole("button", { name: "Upload MP4" }).click();

      await expect
        .poll(async () => (await getVideoState(guestPage)).src)
        .not.toBe(previousGuestSrc);
      await expect
        .poll(async () => (await getVideoState(guestPage)).duration)
        .toBeLessThan(4);

      const replacedGuest = await getVideoState(guestPage);
      expect(replacedGuest.paused).toBe(true);
      expect(replacedGuest.currentTime).toBeLessThan(0.5);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
