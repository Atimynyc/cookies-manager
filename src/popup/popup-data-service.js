import { getCookieStoreIdForTab, getCookiesForUrl, getCookiesIncludingPartitions } from "../shared/cookie-api.js";
import { callChrome } from "../shared/chrome-call.js";
import { compareCookieRows, makeCookieId, toCookieRow } from "../shared/cookie-format.js";
import { getStorageItems } from "../shared/storage-api.js";
import { compareStorageRows, toStorageRow } from "../shared/storage-format.js";
import { parseHttpUrl } from "../shared/url.js";
import { getEditorRowSignature } from "./popup-editor-drafts.js";

const cookieDomain = cookie => cookie.domain.replace(/^\./, "").toLowerCase();

export async function getBrowsableSites(activeTab) {
  const stores = await callChrome("cookies.getAllCookieStores");
  const store = stores.find(({ tabIds }) => tabIds.includes(activeTab?.id));
  if (!store) return { groups: [[], [], []], storeId: "" };
  const [tabs, cookies] = await Promise.all([
    callChrome("tabs.query", {}),
    getCookiesIncludingPartitions({ storeId: store.id })
  ]);
  const storeTabs = new Set(store.tabIds);
  const origins = new Set();
  const openHosts = new Set();
  const current = [];
  const open = [];
  const currentUrl = parseHttpUrl(activeTab.url);
  if (currentUrl) {
    current.push({ key: "current", tab: activeTab });
    origins.add(currentUrl.origin);
    openHosts.add(currentUrl.hostname);
  }
  for (const tab of tabs) {
    const url = parseHttpUrl(tab.url);
    if (!url || !storeTabs.has(tab.id) || Boolean(tab.incognito) !== Boolean(activeTab.incognito)) continue;
    openHosts.add(url.hostname);
    if (origins.has(url.origin)) continue;
    origins.add(url.origin);
    open.push({ key: `tab:${tab.id}`, tab });
  }
  open.sort((left, right) => new URL(left.tab.url).host.localeCompare(new URL(right.tab.url).host));
  const cookieOnly = [...new Set(cookies.map(cookieDomain))].sort().flatMap(host => {
    if (openHosts.has(host)) return [];
    const url = parseHttpUrl(`https://${host}/`);
    if (url?.hostname !== host) return [];
    return [{
      key: `cookie:${host}`,
      tab: { id: null, url: url.href, incognito: Boolean(activeTab.incognito), cookieDomain: true, anchorTabId: activeTab.id }
    }];
  });
  return { groups: [current, open, cookieOnly], storeId: store.id };
}

async function readCookies(tab, storeId, name) {
  if (!tab.cookieDomain) return getCookiesForUrl(tab.url, storeId, name);
  const domain = new URL(tab.url).hostname;
  const details = { domain, storeId };
  if (name !== undefined) details.name = name;
  const cookies = await getCookiesIncludingPartitions(details);
  return cookies.filter(cookie => cookieDomain(cookie) === domain);
}

export async function readCookieChanges(tab, storeId, names) {
  // Chrome filters by one name at a time. Bound IPC for bulk changes and unnamed cookies.
  if (names.size > 8 || names.has("")) {
    return { cookies: await readCookies(tab, storeId), names: null };
  }
  const batches = await Promise.all([...names].map(name => readCookies(tab, storeId, name)));
  return { cookies: batches.flat(), names };
}

export function mergeCookieRows(rows, { cookies, names }) {
  // A name can have multiple paths and partitions. Only remove rows within the query.
  const incoming = new Map(cookies.map(cookie => [makeCookieId(cookie), cookie]));
  const next = [];
  let changed = false;
  for (const row of rows) {
    if (names && !names.has(row.name)) {
      next.push(row);
      continue;
    }
    const cookie = incoming.get(row.id);
    if (!cookie) {
      changed = true;
      continue;
    }
    incoming.delete(row.id);
    if (getEditorRowSignature(row) === getEditorRowSignature({ raw: cookie })) {
      next.push(row);
    } else {
      next.push(toCookieRow(cookie));
      changed = true;
    }
  }
  if (incoming.size) {
    for (const cookie of incoming.values()) next.push(toCookieRow(cookie));
    return next.sort(compareCookieRows);
  }
  return changed ? next : rows;
}

export async function readSiteDataRows(tab, dataView, cookieStoreId = "") {
  if (dataView === "cookies") {
    const cookies = await readCookies(tab, cookieStoreId);
    return cookies.map(toCookieRow).sort(compareCookieRows);
  }

  if (tab.cookieDomain) return [];

  const storageType = dataView === "sessionStorage" ? "session" : "local";
  const items = await getStorageItems(tab.id, tab.url, storageType);
  return items.map(toStorageRow).sort(compareStorageRows);
}

export async function readAllSiteDataRows(tab, cookieStoreId = "") {
  const [cookies, localStorage, sessionStorage] = await Promise.all([
    readSiteDataRows(tab, "cookies", cookieStoreId),
    readSiteDataRows(tab, "localStorage", cookieStoreId),
    readSiteDataRows(tab, "sessionStorage", cookieStoreId)
  ]);
  return { cookies, localStorage, sessionStorage };
}

export function toTargetTab(target) {
  return {
    id: target.tabId,
    url: target.url,
    incognito: target.incognito,
    cookieDomain: target.cookieDomain,
    anchorTabId: target.anchorTabId
  };
}

export async function resolveCookieStoreId(tab) {
  if (!tab?.id) {
    return "";
  }

  try {
    return await getCookieStoreIdForTab(tab.id);
  } catch {
    return "";
  }
}
