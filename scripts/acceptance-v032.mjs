import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createAcceptanceExtension } from "./acceptance-extension-fixture.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const artifactDir = path.join(projectRoot, ".tmp", "v032-acceptance");
const pageErrors = [];
const servers = [];
let context;
let profileDir;
let popup;
let extensionFixture;

try {
  console.log("v0.3.2 acceptance mode: extension page (not native action popup lifecycle)");
  await mkdir(artifactDir, { recursive: true });
  extensionFixture = await createAcceptanceExtension(projectRoot);
  const fixture = await readFile(path.join(projectRoot, "tests", "fixtures", "cookie-test-page.html"));
  const originA = await startServer(fixture);
  const originB = await startServer(fixture);
  profileDir = await mkdtemp(path.join(tmpdir(), "cookie-controller-v032-"));
  context = await chromium.launchPersistentContext(profileDir, {
    locale: "en-US",
    channel: "chromium",
    headless: process.env.HEADED !== "1",
    viewport: { width: 760, height: 800 },
    args: ["--lang=en-US", `--disable-extensions-except=${extensionFixture.extensionRoot}`, `--load-extension=${extensionFixture.extensionRoot}`]
  });
  context.on("page", watchPage);
  context.pages().forEach(watchPage);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const pageA = await context.newPage();
  await pageA.goto(`${originA}/live/?seed=v032`);
  await pageA.evaluate(() => {
    document.cookie = "live_cookie=root; Path=/";
    document.cookie = "live_cookie=000; Path=/live";
  });
  const expires = Math.floor(Date.now() / 1000) + 86400;
  await context.addCookies([
    { url: originA, name: "draft_cookie", value: "baseline", expires },
    { url: originA, name: "other_cookie", value: "other", expires }
  ]);
  popup = await openExtensionPage(extensionId, pageA);
  await enableSitePicker(popup);
  await assertLiveCookieUpdates(pageA);
  console.log("ok: live Cookie updates preserve unchanged cells, selection, focus and drafts without loading flashes");
  await assertDraftFlow(pageA, originA, originB, expires);
  await popup.screenshot({ path: path.join(artifactDir, "v032-popup-draft.png"), fullPage: true });
  console.log("ok: draft retention, conflicts and Reset");
  await assertStaleOrigin(pageA, originA, originB);
  console.log("ok: stale origin read, write and delete rejected");
  await pageA.goto(`${originA}/?seed=v032`);
  await refreshTarget(pageA);
  await assertLocalHistory(pageA, originA, originB);
  console.log("ok: Local Storage history origin isolation");
  await assertSessionHistory(pageA, originA);
  console.log("ok: Session Storage history target isolation");
  const sidePanel = await openExtensionPage(extensionId, pageA, "sidepanel");
  await sidePanel.setViewportSize({ width: 420, height: 800 });
  await assertSavedStateLimit(sidePanel, originA);
  await sidePanel.screenshot({ path: path.join(artifactDir, "v032-sidepanel-state-limit.png"), fullPage: true });
  console.log("ok: Saved States limit and 420px error layout");
  assert.equal(pageErrors.length, 0, pageErrors.join("\n\n"));
  console.log("v0.3.2 extension acceptance ok");
} catch (error) {
  if (popup && !popup.isClosed()) {
    await popup.screenshot({ path: path.join(artifactDir, "v032-failure.png"), fullPage: true }).catch(() => {});
  }
  throw new Error(`${error.stack || error.message}${pageErrors.length ? `\nPage errors:\n${pageErrors.join("\n\n")}` : ""}`);
} finally {
  if (context) await context.close();
  for (const server of servers) {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  if (profileDir) await rm(profileDir, { recursive: true, force: true });
  if (extensionFixture) await extensionFixture.cleanup();
}

async function startServer(fixture) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(fixture);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

function watchPage(page) {
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}\n${error.stack || error.message}`));
}

async function openExtensionPage(extensionId, activePage, surface = "popup") {
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html?surface=${surface}`);
  await activePage.bringToFront();
  await extensionPage.reload();
  await expect(extensionPage.locator("#loadingState")).toBeHidden();
  await expect(extensionPage.locator("#hostLabel")).toContainText(new URL(activePage.url()).host);
  await ensureSitePermission(extensionPage);
  return extensionPage;
}

async function refreshTarget(page) {
  await page.bringToFront();
  await expectSelectedSite(page);
  await popup.locator("#refreshButton").click();
  await expect(popup.locator("#loadingState")).toBeHidden();
  await expectSelectedSite(page);
}

async function enableSitePicker(page) {
  await page.locator("#settingsButton").click();
  await page.locator("#allSitesAccessToggle").click();
  await page.locator("#allSitesAccessDialogConfirmButton").click();
  await expect(page.locator("#allSitesAccessDialog")).toBeHidden();
  await expect(page.locator("#siteSelect")).toBeEnabled();
}

async function selectTarget(page) {
  const label = await getSiteLabel(page);
  await popup.locator("#siteSelect").click();
  await popup.getByRole("option", { name: label, exact: true }).click();
  await expectSelectedSite(page);
}

async function expectSelectedSite(page) {
  await expect(popup.locator("#siteSelect")).toHaveValue(await getSiteLabel(page));
  await expect(popup.locator("#loadingState")).toBeHidden();
}

async function getSiteLabel(page) {
  return `${new URL(page.url()).host} - ${await page.title()}`;
}

async function ensureSitePermission(page) {
  const permissionDialog = page.locator("#siteAccessDialog");
  if (await permissionDialog.isVisible()) {
    await page.locator("#siteAccessDialogAllowButton").click();
    await expect(permissionDialog).toBeHidden();
  }
}

async function selectItem(name) {
  if (await popup.locator("#historyPanel").isVisible()) {
    await popup.locator("#historyViewButton").click();
  }
  await popup.locator("#searchInput").fill(name);
  const row = popup.locator("#cookieTableBody tr").filter({ has: popup.locator("td:nth-child(2)", { hasText: name }) }).first();
  await row.click();
  await expect(popup.locator("#editorName")).toHaveText(name);
  return row;
}

async function switchView(view) {
  await popup.locator(`.data-switch button[data-view="${view}"]`).click();
  await expect(popup.locator("body")).toHaveAttribute("data-view", view);
  await expect(popup.locator("#loadingState")).toBeHidden();
}

async function assertLiveCookieUpdates(page) {
  const rows = popup.locator("#cookieTableBody tr");
  const stable = rows.filter({ hasText: "draft_cookie" });
  const live = rows.filter({ hasText: "live_cookie" });
  await expect(live).toHaveCount(2);
  await stable.click();
  await stable.locator("input").check();
  const editor = popup.locator("#valueInput");
  await editor.fill("unsaved");
  await editor.evaluate(input => input.setSelectionRange(2, 5));
  const check = await popup.evaluateHandle(() => {
    const rows = [...document.querySelectorAll("#cookieTableBody tr")];
    const changing = rows.find(row => row.cells[4].textContent === "/live");
    const fixed = [...changing.cells].filter(cell => !cell.classList.contains("value-cell") && !cell.classList.contains("select-cell"));
    const touched = [];
    const observer = new MutationObserver(records => touched.push(...records));
    observer.observe(document.querySelector("#loadingState"), { attributes: true, attributeFilter: ["hidden"] });
    const stableCells = rows.filter(row => row !== changing).flatMap(row => [...row.cells]
      .filter(cell => !cell.classList.contains("select-cell")));
    for (const node of [...stableCells, ...fixed]) {
      observer.observe(node, { subtree: true, attributes: true, childList: true, characterData: true });
    }
    return () => {
      observer.disconnect();
      const input = document.querySelector("#valueInput");
      return {
        retained: [...rows, ...stableCells, ...fixed].every(node => node.isConnected),
        mutations: touched.length,
        focused: document.activeElement === input,
        selection: [input.selectionStart, input.selectionEnd]
      };
    };
  });
  await page.evaluate(() => {
    for (let i = 1; i <= 12; i++) document.cookie = `live_cookie=${String(i).padStart(3, "0")}; Path=/live`;
    document.cookie = "added_cookie=new; Path=/";
  });
  await expect(live.locator(".value-cell-text")).toHaveText(["root", "012"]);
  // A trailing debounce would never show a new value until the writer stops.
  await page.evaluate(() => {
    let i = 0;
    document.title = "Live cookie updates";
    window.cookieWriter = setInterval(() => {
      document.cookie = `live_cookie=t${String(i++ % 100).padStart(2, "0")}; Path=/live`;
    }, 50);
  });
  try {
    await expect(live.locator(".value-cell-text")).toHaveText(["root", /^t\d{2}$/]);
  } finally {
    await page.evaluate(() => clearInterval(window.cookieWriter));
  }
  const added = rows.filter({ hasText: "added_cookie" });
  await expect(added).toHaveCount(1);
  await expect(rows.locator(".select-index")).toHaveText(["1", "2", "3", "4", "5"]);
  await page.evaluate(() => { document.cookie = "added_cookie=; Path=/; Max-Age=0"; });
  await expect(added).toHaveCount(0);
  await expect(rows.locator(".select-index")).toHaveText(["1", "2", "3", "4"]);
  assert.deepEqual(await check.evaluate(read => read()), {
    retained: true, mutations: 0, focused: true, selection: [2, 5]
  });
  await check.dispose();
  await expect(stable.locator("input")).toBeChecked();
  await expect(editor).toHaveValue("unsaved");
  await stable.locator("input").uncheck();
  await popup.locator("#resetButton").click();
  const search = popup.locator("#searchInput");
  await search.fill("value-for-live-filter");
  await expect(rows).toHaveCount(0);
  await page.evaluate(() => { document.cookie = "live_cookie=value-for-live-filter; Path=/live"; });
  await expect(live).toHaveCount(1);
  await expect(popup.locator("#searchCount")).toHaveText("1");
  await page.evaluate(() => {
    document.cookie = "live_cookie=; Path=/live; Max-Age=0";
    document.cookie = "live_cookie=; Path=/; Max-Age=0";
  });
  await expect(rows).toHaveCount(0);
  await search.clear();
}

async function assertDraftFlow(pageA, originA, originB, expires) {
  const row = await selectItem("draft_cookie");
  const value = popup.locator("#valueInput");
  const expiration = popup.locator("#expirationInput");
  const originalExpiration = await expiration.inputValue();
  await value.fill("retained-draft");
  await row.click();
  await expect(value).toHaveValue("retained-draft");
  await selectItem("other_cookie");
  await selectItem("draft_cookie");
  await expect(value).toHaveValue("retained-draft");
  await refreshTarget(pageA);
  await expect(value).toHaveValue("retained-draft");
  await expect(popup.locator("#editorFavoriteButton")).toBeEnabled();
  const otherSite = await context.newPage();
  await otherSite.goto(`${originB}/?seed=other-site`);
  await pageA.bringToFront();
  await selectTarget(otherSite);
  await selectItem("draft_cookie");
  await expect(value).toHaveValue("baseline");
  await selectTarget(pageA);
  await selectItem("draft_cookie");
  await expect(value).toHaveValue("retained-draft");
  await otherSite.close();
  await switchView("localStorage");
  await switchView("cookies");
  await selectItem("draft_cookie");
  await expect(value).toHaveValue("retained-draft");
  await context.addCookies([{ url: originA, name: "draft_cookie", value: "external-change", expires }]);
  await refreshTarget(pageA);
  await expect(value).toHaveValue("retained-draft");
  await popup.locator("#saveButton").click();
  await expect(popup.locator("#confirmDialogTitle")).toHaveText("Overwrite changed item?");
  await popup.locator("#confirmDialogCancelButton").click();
  assert.equal((await context.cookies(originA)).find((cookie) => cookie.name === "draft_cookie").value, "external-change");
  await expect(value).toHaveValue("retained-draft");
  await popup.locator("#saveButton").click();
  await popup.locator("#confirmDialogDeleteButton").click();
  await expect(popup.locator("#statusMessage")).toHaveText("Saved draft_cookie.");
  assert.equal((await context.cookies(originA)).find((cookie) => cookie.name === "draft_cookie").value, "retained-draft");
  await value.fill("discard-me");
  await expiration.fill("");
  await popup.locator("#resetButton").click();
  await expect(value).toHaveValue("retained-draft");
  await expect(expiration).toHaveValue(originalExpiration);
  await expect(popup.locator("#saveButton")).toBeDisabled();
}

async function assertStaleOrigin(pageA, originA, originB) {
  const tabId = await popup.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url).id, pageA.url());
  await pageA.goto(`${originB}/?seed=other-origin`);
  await pageA.evaluate(() => localStorage.setItem("origin_guard", "keep-B"));
  const results = await popup.evaluate(async ({ tabId, originA }) => {
    const api = await import(chrome.runtime.getURL("src/shared/storage-api.js"));
    const operations = [
      () => api.getStorageItems(tabId, originA, "local"),
      () => api.setStorageValue(tabId, originA, "local", "origin_guard", "wrong-A"),
      () => api.removeStorageItem(tabId, originA, "local", "origin_guard")
    ];
    const results = [];
    for (const operation of operations) {
      try { await operation(); results.push("unexpected success"); }
      catch (error) { results.push(error.message); }
    }
    return results;
  }, { tabId, originA });
  for (const result of results) assert.match(result, /changed sites/);
  assert.equal(await pageA.evaluate(() => localStorage.getItem("origin_guard")), "keep-B");
}

async function assertSessionHistory(pageA, originA) {
  await switchView("sessionStorage");
  await selectItem("session_plain");
  await popup.locator("#valueInput").fill("session-edited-v032");
  await popup.locator("#saveButton").click();
  await expect(popup.locator("#statusMessage")).toHaveText("Saved session_plain.");
  const otherTab = await context.newPage();
  await otherTab.goto(`${originA}/?seed=other-tab`);
  await otherTab.evaluate(() => { document.title = "Other session tab"; });
  await otherTab.bringToFront();
  await expectSelectedSite(otherTab);
  await popup.locator("#historyViewButton").click();
  const historyItem = popup.locator("#historyList li").filter({ hasText: "session_plain" }).first();
  const undo = historyItem.locator(".history-undo-button");
  await expect(undo).toBeDisabled();
  await expect(undo).toHaveAttribute("title", /original tab/);
  assert.equal(await otherTab.evaluate(() => sessionStorage.getItem("session_plain")), "session-before-other-tab");
  await pageA.bringToFront();
  await expectSelectedSite(pageA);
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(popup.locator("#statusMessage")).toHaveText("Undid the selected change.");
  assert.equal(await pageA.evaluate(() => sessionStorage.getItem("session_plain")), "session-before-v032");
}

async function assertLocalHistory(pageA, originA, originB) {
  await switchView("localStorage");
  await selectItem("local_plain");
  await popup.locator("#valueInput").fill("local-edited-v032");
  await popup.locator("#saveButton").click();
  await expect(popup.locator("#statusMessage")).toHaveText("Saved local_plain.");
  const otherSite = await context.newPage();
  await otherSite.goto(`${originB}/?seed=local-other`);
  await pageA.bringToFront();
  await selectTarget(otherSite);
  await switchView("localStorage");
  await popup.locator("#historyViewButton").click();
  const undo = popup.locator("#historyList li").filter({ hasText: "local_plain" }).first().locator(".history-undo-button");
  await expect(undo).toBeDisabled();
  await expect(undo).toHaveAttribute("title", `Undo is only available for ${originA}.`);
  assert.equal(await otherSite.evaluate(() => localStorage.getItem("local_plain")), "local-before-local-other");
  await selectTarget(pageA);
  if (await popup.locator("#historyPanel").isHidden()) await popup.locator("#historyViewButton").click();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(popup.locator("#statusMessage")).toHaveText("Undid the selected change.");
  assert.equal(await pageA.evaluate(() => localStorage.getItem("local_plain")), "local-before-v032");
  await otherSite.close();
}

async function assertSavedStateLimit(sidePanel, originA) {
  const before = await sidePanel.evaluate(async (url) => {
    const { createSiteProfile } = await import(chrome.runtime.getURL("src/shared/site-profiles.js"));
    const { createSiteDataPackage } = await import(chrome.runtime.getURL("src/shared/site-data-package.js"));
    const dataPackage = createSiteDataPackage({ url, cookies: [], localStorage: [], sessionStorage: [] });
    const profiles = Array.from({ length: 50 }, (_, index) => createSiteProfile({
      id: `v032-profile-${index}`, name: `Saved state ${index + 1}`, dataPackage
    }));
    await chrome.storage.local.set({ siteDataProfiles: profiles });
    return profiles;
  }, originA);
  await sidePanel.locator("#profilesButton").click();
  await expect(sidePanel.locator("#profileCount")).toHaveText("50 saved");
  await sidePanel.locator(".profile-item").first().getByRole("button", { name: "Copy", exact: true }).click();
  await expect(sidePanel.locator("#profileListError")).toContainText("You can save up to 50 snapshots");
  await expect(sidePanel.locator("#profileListError")).toBeVisible();
  const after = await sidePanel.evaluate(async () => (await chrome.storage.local.get("siteDataProfiles")).siteDataProfiles);
  assert.deepEqual(after, before);
  const layout = await sidePanel.locator("#profileListError").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, height: rect.height, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, viewport: innerWidth };
  });
  assert.ok(layout.height > 30, JSON.stringify(layout));
  assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1, JSON.stringify(layout));
  assert.ok(layout.scrollWidth <= layout.clientWidth + 1, JSON.stringify(layout));
}
