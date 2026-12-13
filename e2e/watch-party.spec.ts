import path from "node:path";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

const SAMPLE_MP4 = path.resolve("e2e/fixtures/sample.mp4");
const REPLACEMENT_MP4 = path.resolve("e2e/fixtures/replacement.mp4");
const NICKNAME_STORAGE_KEY = "multiverse_nickname";

interface Party {
  contexts: BrowserContext[];
  hostPage: Page;
  guestPage: Page;
  roomUrl: string;
}

interface VideoState {
  currentTime: number;
  paused: boolean;
  duration: number;
  src: string;
}

async function safeClose(context: BrowserContext): Promise<void> {
  async function settleWithin(operation: () => Promise<unknown>): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cleanup = Promise.resolve()
      .then(operation)
      .then(() => undefined, () => undefined);

    try {
      await Promise.race([
        cleanup,
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 5_000);
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  await settleWithin(() =>
    Promise.allSettled(
      context.pages().map((page) => page.close({ runBeforeUnload: false })),
    ),
  );
  await settleWithin(() => Promise.allSettled([context.close()]));
}

async function createNamedContext(
  browser: Browser,
  nickname: string,
): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: NICKNAME_STORAGE_KEY, value: nickname },
  );
  return context;
}

async function setupParty(browser: Browser): Promise<Party> {
  const contexts: BrowserContext[] = [];

  try {
    const hostContext = await createNamedContext(browser, "Host");
    contexts.push(hostContext);
    const hostPage = await hostContext.newPage();

    await hostPage.goto("/");
    await hostPage.getByRole("button", { name: "Create a universe" }).click();
    await hostPage.getByRole("button", { name: "Enter universe" }).click();
    await expect(hostPage).toHaveURL(/\/room\/.+/);
    const roomUrl = hostPage.url();
    await expect(hostPage.getByRole("heading", { name: "Host" })).toBeVisible();
    await expect(hostPage.getByText("Connected", { exact: true })).toBeVisible();

    const guestContext = await createNamedContext(browser, "Guest");
    contexts.push(guestContext);
    const guestPage = await guestContext.newPage();
    await guestPage.goto(roomUrl);
    await expect(guestPage.getByRole("heading", { name: "Guest" })).toBeVisible();
    await expect(guestPage.getByText("Connected", { exact: true })).toBeVisible();

    return { contexts, hostPage, guestPage, roomUrl };
  } catch (error) {
    await Promise.all(contexts.map(safeClose));
    throw error;
  }
}

async function addLateViewer(
  browser: Browser,
  party: Party,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await createNamedContext(browser, "Late guest");
  party.contexts.push(context);
  const page = await context.newPage();
  await page.goto(party.roomUrl);
  await expect(page.getByRole("heading", { name: "Guest" })).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  return { context, page };
}

async function closeParty(party: Party): Promise<void> {
  await Promise.all(party.contexts.map(safeClose));
}

async function waitForVideoReady(page: Page): Promise<void> {
  await expect(page.locator("video[src]")).toBeVisible();
  await expect
    .poll(async () =>
      page.locator("video").evaluate((video: HTMLVideoElement) => video.readyState),
    )
    .toBeGreaterThanOrEqual(1);
}

async function getVideoState(page: Page): Promise<VideoState> {
  return page.locator("video").evaluate((video: HTMLVideoElement) => ({
    currentTime: video.currentTime,
    paused: video.paused,
    duration: video.duration,
    src: video.getAttribute("src") ?? "",
  }));
}

async function uploadVideo(party: Party, fixture: string): Promise<void> {
  await party.hostPage.locator('input[type="file"]').setInputFiles(fixture);
  await party.hostPage.getByRole("button", { name: "Upload MP4" }).click();
  await expect(
    party.hostPage.getByText(`Uploaded ${path.basename(fixture)}`, { exact: false }),
  ).toBeVisible();
  await waitForVideoReady(party.hostPage);
  await waitForVideoReady(party.guestPage);

  for (const page of [party.hostPage, party.guestPage]) {
    const duration = async (): Promise<number> => (await getVideoState(page)).duration;
    await expect.poll(duration).toBeGreaterThanOrEqual(2);
    await expect.poll(duration).toBeLessThanOrEqual(3);
  }
}

async function joinPlayback(party: Party): Promise<void> {
  await party.hostPage.getByRole("button", { name: "Click to join" }).click();
  await party.guestPage.getByRole("button", { name: "Click to join" }).click();
}

test.describe("MultiVerse E2E", () => {
  test("create, upload, and guest sees player", async ({ browser }) => {
    test.setTimeout(180_000);
    const party = await setupParty(browser);

    try {
      await uploadVideo(party, SAMPLE_MP4);
      await expect(party.hostPage.locator("video[src]")).toBeVisible();
      await expect(party.guestPage.locator("video[src]")).toBeVisible();
      await expect(
        party.guestPage.getByRole("button", { name: "Click to join" }),
      ).toBeVisible();
    } finally {
      await closeParty(party);
    }
  });

  test("host play, pause, and seek reach the guest", async ({ browser }) => {
    test.setTimeout(180_000);
    const party = await setupParty(browser);

    try {
      await uploadVideo(party, SAMPLE_MP4);
      await joinPlayback(party);
      await party.hostPage.waitForTimeout(250);

      await party.hostPage.locator("video").evaluate((video: HTMLVideoElement) =>
        video.play(),
      );
      await expect
        .poll(async () => (await getVideoState(party.guestPage)).paused)
        .toBe(false);

      await party.hostPage.locator("video").evaluate((video: HTMLVideoElement) =>
        video.pause(),
      );
      await expect
        .poll(async () => (await getVideoState(party.guestPage)).paused)
        .toBe(true);

      await party.hostPage.locator("video").evaluate((video: HTMLVideoElement) => {
        video.currentTime = 1.4;
      });
      await expect
        .poll(async () =>
          Math.abs((await getVideoState(party.guestPage)).currentTime - 1.4),
        )
        .toBeLessThan(0.5);
    } finally {
      await closeParty(party);
    }
  });

  test("late join and guest refresh resume synchronized playback", async ({ browser }) => {
    test.setTimeout(180_000);
    const party = await setupParty(browser);

    try {
      await uploadVideo(party, SAMPLE_MP4);
      await joinPlayback(party);
      await party.hostPage.waitForTimeout(250);

      await party.hostPage.locator("video").evaluate((video: HTMLVideoElement) => {
        video.currentTime = 1;
      });
      await party.hostPage.locator("video").evaluate((video: HTMLVideoElement) =>
        video.play(),
      );

      const { page: latePage } = await addLateViewer(browser, party);
      await waitForVideoReady(latePage);
      await latePage.getByRole("button", { name: "Click to join" }).click();
      await expect
        .poll(async () => (await getVideoState(latePage)).paused)
        .toBe(false);
      await expect
        .poll(async () =>
          Math.abs(
            (await getVideoState(latePage)).currentTime -
              (await getVideoState(party.hostPage)).currentTime,
          ),
        )
        .toBeLessThan(1);

      await party.hostPage.locator("video").evaluate((video: HTMLVideoElement) => {
        video.pause();
        video.currentTime = 1.8;
      });
      await expect
        .poll(async () =>
          Math.abs((await getVideoState(party.hostPage)).currentTime - 1.8),
        )
        .toBeLessThan(0.2);

      await party.guestPage.reload();
      await waitForVideoReady(party.guestPage);
      await party.guestPage.getByRole("button", { name: "Click to join" }).click();
      await expect
        .poll(async () => (await getVideoState(party.guestPage)).paused)
        .toBe(true);
      await expect
        .poll(async () =>
          Math.abs((await getVideoState(party.guestPage)).currentTime - 1.8),
        )
        .toBeLessThan(0.5);
    } finally {
      await closeParty(party);
    }
  });

  test("video replacement updates the guest player", async ({ browser }) => {
    test.setTimeout(180_000);
    const party = await setupParty(browser);

    try {
      await uploadVideo(party, SAMPLE_MP4);
      await joinPlayback(party);
      const previousGuestSrc = (await getVideoState(party.guestPage)).src;

      await uploadVideo(party, REPLACEMENT_MP4);
      await expect
        .poll(async () => (await getVideoState(party.guestPage)).src)
        .not.toBe(previousGuestSrc);

      const replacedGuest = await getVideoState(party.guestPage);
      expect(replacedGuest.paused).toBe(true);
      expect(replacedGuest.currentTime).toBeLessThan(0.5);
      expect(replacedGuest.duration).toBeGreaterThanOrEqual(2);
      expect(replacedGuest.duration).toBeLessThanOrEqual(3);
    } finally {
      await closeParty(party);
    }
  });
});
