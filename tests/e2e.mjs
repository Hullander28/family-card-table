import { chromium } from "playwright";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4173/family-card-table/";
const SETUP = process.env.SETUP_CODE || "";
const VIEW = { width: 844, height: 390 };

async function fresh(browser) {
  const context = await browser.newContext({ viewport: VIEW, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE, { waitUntil: "networkidle" });
  return { context, page };
}

async function signIn(page, { username, password, displayName, invite, setup }) {
  if (setup) {
    await page.getByTestId("setup-code").fill(SETUP);
    await page.getByTestId("username").fill(username);
    await page.getByTestId("password").fill(password);
    await page.locator('input[name="displayName"]').fill(displayName);
    await page.getByTestId("auth-submit").click();
  } else if (invite) {
    await page.goto(`${BASE}?invite=${invite}`, { waitUntil: "networkidle" });
    const lobbyAlready = await page.getByText("Game Lobby").count();
    if (!lobbyAlready) {
      await page.locator('input[name="displayName"]').fill(displayName);
      await page.getByTestId("username").fill(username);
      await page.getByTestId("password").fill(password);
      await page.getByTestId("auth-submit").click();
      const outcome = await Promise.race([
        page.locator('[data-screen="lobby"], [data-screen="table"]').waitFor().then(() => "in"),
        page.locator(".err").filter({ hasText: /taken|wrong|invite/i }).waitFor().then(() => "taken"),
      ]);
      if (outcome === "taken") {
        await page.getByText("Have an account? Sign in").click();
        await page.getByTestId("username").fill(username);
        await page.getByTestId("password").fill(password);
        await page.getByTestId("auth-submit").click();
      }
    }
  } else {
    await page.getByTestId("username").fill(username);
    await page.getByTestId("password").fill(password);
    await page.getByTestId("auth-submit").click();
  }
  await page.locator('[data-screen="lobby"], [data-screen="table"]').waitFor();
  if (await page.getByTestId("hand").count()) {
    await page.getByLabel("Table menu").click();
    await page.getByRole("button", { name: "Lobby" }).click();
  }
  if (await page.getByTestId("to-lobby").count()) await page.getByTestId("to-lobby").click();
  if (await page.getByText("Waiting Room").count()) await page.getByText("Leave").click();
  await page.getByText("Game Lobby").waitFor();
}

async function makeInvite(page) {
  await page.getByTestId("make-invite").click();
  await page.getByTestId("invite-link").waitFor();
  const text = await page.getByTestId("invite-link").innerText();
  assert.match(text, /\/family-card-table\/\?invite=[A-Z0-9]+/);
  const match = text.match(/invite=([A-Z0-9]+)/);
  assert.ok(match, `invite missing in ${text}`);
  await page.getByRole("button", { name: "Close" }).click();
  return match[1];
}

async function disableTimers(page) {
  await page.getByRole("button", { name: "Restore Defaults" }).click();
  for (const title of ["Fast turn timer", "3-minute match limit"]) {
    const row = page.locator("button.rule", { hasText: title });
    if ((await row.locator(".state").innerText()) === "ON") await row.click();
  }
}

async function snapshot(page) {
  const hand = page.getByTestId("hand");
  if (!(await hand.count())) return "";
  return [
    await hand.getAttribute("data-turn"),
    await hand.getAttribute("data-phase"),
    await page.locator("[data-card-id]").count(),
    await page.getByTestId("rematch").count(),
    await page.locator("[data-color]").count(),
  ].join(":");
}

async function waitForChange(page, before) {
  const started = Date.now();
  while (Date.now() - started < 2500) {
    if ((await snapshot(page)) !== before) return;
    await page.waitForTimeout(100);
  }
}

async function act(page) {
  if (await page.getByTestId("rematch").count()) return "done";
  if (await page.locator("[data-color]").count()) {
    const before = await snapshot(page);
    await page.locator("[data-color]").first().click();
    await waitForChange(page, before);
    return "color";
  }
  if (await page.getByTestId("draw-penalty").count()) {
    const before = await snapshot(page);
    await page.getByTestId("draw-penalty").click();
    await waitForChange(page, before);
    return "draw-penalty";
  }
  if (await page.getByText("Swap hands with").count()) {
    const before = await snapshot(page);
    await page.locator(".dialog .btn").first().click();
    await waitForChange(page, before);
    return "swap";
  }
  const hand = page.getByTestId("hand");
  if (!(await hand.count())) return "wait";
  const turn = await hand.getAttribute("data-turn");
  const you = await hand.getAttribute("data-you");
  const phase = await hand.getAttribute("data-phase");
  if (turn !== you) return "wait";
  if (await page.getByTestId("call-uno").count()) {
    const cards = await page.locator("[data-card-id]").count();
    if (cards <= 2) await page.getByTestId("call-uno").click();
  }
  const before = await snapshot(page);
  const playable = page.locator('[data-card-id][data-playable="1"]');
  if (await playable.count()) {
    const box = await playable.first().boundingBox();
    if (!box) return "wait";
    await page.mouse.click(box.x + 12, box.y + 28);
    await waitForChange(page, before);
    return "play";
  }
  if (phase === "drawn") {
    await page.getByText("Keep card").click();
    await waitForChange(page, before);
    return "keep";
  }
  await page.getByTestId("deck").click();
  await waitForChange(page, before);
  return "draw";
}

async function playMatch(pages, label) {
  const started = Date.now();
  let steps = 0;
  while (Date.now() - started < 300000) {
    let done = 0;
    for (const page of pages) {
      const result = await act(page);
      if (result === "done") done++;
      if (result !== "wait" && result !== "done") steps++;
    }
    if (done === pages.length) {
      console.log(`${label}: finished in ${steps} actions`);
      return;
    }
    await pages[0].waitForTimeout(120);
  }
  throw new Error(`${label}: match did not finish`);
}

assert.ok(SETUP, "SETUP_CODE is required for the local owner setup");
assert.match(BASE, /\/family-card-table\/$/);

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
try {
  const closed = await fresh(browser);
  const closedText = await closed.page.locator("h1").innerText();
  if (closedText.includes("Table closed") || closedText.includes("Set up the table")) {
    const claimable = await closed.page.getByTestId("auth-submit").count();
    if (!SETUP) assert.equal(claimable, 0);
  }
  await closed.context.close();

  const steven = await fresh(browser);
  const setupVisible = await steven.page.getByText("Set up the table").count();
  if (setupVisible) await signIn(steven.page, { username: "steven", password: "table1", displayName: "Steven", setup: true });
  else await signIn(steven.page, { username: "steven", password: "table1" });

  const inviteB = await makeInvite(steven.page);
  const britt = await fresh(browser);
  await signIn(britt.page, { username: "britt", password: "table1", displayName: "Britt", invite: inviteB });
  assert.equal(await britt.page.getByTestId("make-invite").count(), 0);

  await steven.page.getByTestId("mode-duo").click();
  await steven.page.getByTestId("create-table").click();
  await steven.page.getByText("Table Rules").waitFor();
  await disableTimers(steven.page);
  await steven.page.getByTestId("confirm-create").click();
  await steven.page.getByTestId("waiting-code").waitFor();
  const duoCode = (await steven.page.getByTestId("waiting-code").innerText()).trim();
  const duoLink = await steven.page.locator(".waitlink").innerText();
  assert.match(duoLink, new RegExp(`/family-card-table/\\?table=${duoCode}`));

  const linked = await browser.newContext({ viewport: VIEW, isMobile: true, hasTouch: true });
  const linkedPage = await linked.newPage();
  await linkedPage.goto(`${BASE}?table=${duoCode}`, { waitUntil: "networkidle" });
  await linkedPage.getByTestId("username").fill("britt");
  await linkedPage.getByTestId("password").fill("table1");
  await linkedPage.getByTestId("auth-submit").click();
  await linkedPage.getByTestId("waiting-code").waitFor();
  await linked.close();

  await britt.page.getByTestId("table-code").fill(duoCode);
  await britt.page.getByTestId("join-table").click();
  await britt.page.getByTestId("waiting-code").waitFor();
  await steven.page.getByTestId("start-match").click();
  await steven.page.getByTestId("hand").waitFor();
  await britt.page.getByTestId("hand").waitFor();
  const bg = await steven.page.locator("img.bg").getAttribute("src");
  assert.match(bg || "", /\/family-card-table\/themes\//);
  await playMatch([steven.page, britt.page], "2-player");
  await steven.page.getByTestId("rematch").click();
  await britt.page.getByTestId("rematch").click();
  await steven.page.getByTestId("hand").waitFor();
  console.log("2-player rematch started");
  for (const page of [steven.page, britt.page]) {
    await page.getByLabel("Table menu").click();
    await page.getByRole("button", { name: "Lobby" }).click();
    await page.getByText("Game Lobby").waitFor();
  }

  const guests = [];
  for (const name of ["player3", "player4"]) {
    const code = await makeInvite(steven.page);
    const guest = await fresh(browser);
    await signIn(guest.page, { username: name, password: "table1", displayName: name === "player3" ? "Player 3" : "Player 4", invite: code });
    guests.push(guest);
  }

  await steven.page.getByTestId("mode-multi").click();
  await steven.page.getByTestId("create-table").click();
  await disableTimers(steven.page);
  await steven.page.locator(".count", { hasText: "4" }).click();
  await steven.page.getByTestId("confirm-create").click();
  const multiCode = (await steven.page.getByTestId("waiting-code").innerText()).trim();
  for (const guest of [britt, ...guests]) {
    await guest.page.getByTestId("table-code").fill(multiCode);
    await guest.page.getByTestId("join-table").click();
    await guest.page.getByTestId("waiting-code").waitFor();
  }
  await steven.page.getByTestId("start-match").click();
  const four = [steven.page, britt.page, guests[0].page, guests[1].page];
  for (const page of four) await page.getByTestId("hand").waitFor();
  await playMatch(four, "4-player");
  console.log("e2e ok");
} finally {
  await browser.close();
}
