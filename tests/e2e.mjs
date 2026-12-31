import { chromium } from "playwright";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4173/family-card-table/";
const VIEW = { width: 844, height: 390 };

async function fresh(browser, url = BASE) {
  const context = await browser.newContext({
    viewport: VIEW,
    isMobile: true,
    hasTouch: true,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(url, { waitUntil: "networkidle" });
  return { context, page };
}

async function createAccount(page, { email, password, displayName }) {
  if (await page.getByText("Have an account? Sign in").count()) {
    // already on the create-account form
  } else if (await page.getByText("New here? Create an account").count()) {
    await page.getByText("New here? Create an account").click();
  }
  await page.getByTestId("display-name").fill(displayName);
  await page.getByTestId("email").fill(email);
  await page.getByTestId("password").fill(password);
  await page.getByTestId("auth-submit").click();
  await page.locator('[data-screen="lobby"], [data-screen="table"]').waitFor();
}

async function signIn(page, email, password) {
  if (await page.getByText("Have an account? Sign in").count()) {
    await page.getByText("Have an account? Sign in").click();
  }
  await page.getByTestId("email").fill(email);
  await page.getByTestId("password").fill(password);
  await page.getByTestId("auth-submit").click();
  await page.locator('[data-screen="lobby"], [data-screen="table"]').waitFor();
}

async function disableTimers(page) {
  await page.getByRole("button", { name: "Restore Defaults" }).click();
  await page.getByTestId("turn-0").click();
  const row = page.locator("button.rule", { hasText: "3-minute match limit" });
  if ((await row.locator(".state").innerText()) === "ON") await row.click();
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
  if ((await hand.getAttribute("data-ready")) === "0") return "wait";
  if ((await hand.getAttribute("data-busy")) === "1") return "wait";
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
    if (await page.getByText("Keep card").count()) await page.getByText("Keep card").click();
    else await page.getByTestId("deck").click();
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

assert.match(BASE, /\/family-card-table\/$/);

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
try {
  const steven = await fresh(browser);
  assert.equal(await steven.page.getByTestId("email").getAttribute("autocapitalize"), "off");
  assert.equal(await steven.page.getByTestId("email").getAttribute("autocorrect"), "off");
  assert.equal(await steven.page.getByTestId("email").getAttribute("autocomplete"), "username");
  assert.equal(await steven.page.getByTestId("password").getAttribute("autocapitalize"), "off");
  assert.equal(await steven.page.getByTestId("password").getAttribute("autocomplete"), "current-password");
  await steven.page.getByText("New here? Create an account").click();
  assert.equal(await steven.page.getByTestId("email").getAttribute("autocomplete"), "email");
  assert.equal(await steven.page.getByTestId("email").getAttribute("autocapitalize"), "off");
  await steven.page.getByTestId("show-password").click();
  assert.equal(await steven.page.getByTestId("password").getAttribute("type"), "text");
  assert.equal(await steven.page.getByTestId("password").getAttribute("autocapitalize"), "off");
  await createAccount(steven.page, { email: "steven@example.com", password: "table1", displayName: "Steven" });
  await steven.page.getByText("Game Lobby").waitFor();

  await steven.page.reload({ waitUntil: "networkidle" });
  await steven.page.getByText("Game Lobby").waitFor();
  console.log("session stayed signed in after reload");

  await steven.page.getByTestId("mode-duo").click();
  await steven.page.getByTestId("create-table").click();
  await steven.page.getByText("Table Rules").waitFor();
  assert.equal(await steven.page.getByTestId("turn-30").evaluate((el) => el.classList.contains("on")), true);
  await disableTimers(steven.page);
  assert.equal(await steven.page.locator("button.rule", { hasText: "Must play a drawn card" }).locator(".state").innerText(), "ON");
  assert.equal(await steven.page.getByTestId("turn-0").evaluate((el) => el.classList.contains("on")), true);
  await steven.page.getByTestId("confirm-create").click();
  await steven.page.getByTestId("waiting-code").waitFor();
  const duoCode = (await steven.page.getByTestId("waiting-code").innerText()).trim();
  assert.match(duoCode, /^[A-HJ-NP-Z2-9]{6}$/);
  const shareLink = (await steven.page.getByTestId("share-link").innerText()).trim();
  assert.match(shareLink, new RegExp(`/family-card-table/\\?table=${duoCode}`));
  await steven.page.getByTestId("share-invite").click();
  await steven.page.getByText(/Link copied|Invite ready|family-card-table/).waitFor();

  const britt = await fresh(browser, shareLink);
  await britt.page.getByText(`join table ${duoCode}`).waitFor();
  await createAccount(britt.page, { email: "britt@example.com", password: "table1", displayName: "Britt" });
  await britt.page.getByTestId("waiting-code").waitFor();
  assert.equal((await britt.page.getByTestId("waiting-code").innerText()).trim(), duoCode);

  await steven.page.getByTestId("start-match").click();
  await steven.page.getByTestId("hand").waitFor();
  await britt.page.getByTestId("hand").waitFor();
  await playMatch([steven.page, britt.page], "2-player share link");
  for (const page of [steven.page, britt.page]) {
    await page.getByTestId("to-lobby").click();
    await page.getByText("Game Lobby").waitFor();
  }

  const guests = [];
  for (const [email, name] of [["player3@example.com", "Player 3"], ["player4@example.com", "Player 4"]]) {
    const guest = await fresh(browser);
    await createAccount(guest.page, { email, password: "table1", displayName: name });
    await guest.page.getByText("Game Lobby").waitFor();
    guests.push(guest);
  }

  await steven.page.getByTestId("mode-multi").click();
  await steven.page.getByTestId("create-table").click();
  await disableTimers(steven.page);
  await steven.page.locator(".count", { hasText: "4" }).click();
  await steven.page.getByTestId("confirm-create").click();
  const multiCode = (await steven.page.getByTestId("waiting-code").innerText()).trim();
  const multiLink = (await steven.page.getByTestId("share-link").innerText()).trim();

  const linked = await fresh(browser, multiLink);
  await signIn(linked.page, "britt@example.com", "table1");
  await linked.page.getByTestId("waiting-code").waitFor();
  await linked.context.close();

  await britt.page.getByTestId("table-code").fill(multiCode);
  await britt.page.getByTestId("join-table").click();
  await britt.page.getByTestId("waiting-code").waitFor();
  for (const guest of guests) {
    await guest.page.getByTestId("table-code").fill(multiCode);
    await guest.page.getByTestId("join-table").click();
    await guest.page.getByTestId("waiting-code").waitFor();
  }
  await steven.page.getByTestId("start-match").click();
  const four = [steven.page, britt.page, guests[0].page, guests[1].page];
  for (const page of four) await page.getByTestId("hand").waitFor();
  await playMatch(four, "4-player code join");
  console.log("e2e ok");
} finally {
  await browser.close();
}
