import { t } from "./i18n.js";
import { callChrome } from "./chrome-call.js";
import { hasAllSitesPermission } from "./cookie-api.js";
import { getAllSitesAccessIntent } from "./settings-store.js";
import { parseHttpUrl } from "./url.js";

export function createOperationContext(tab, cookieStoreId = "") {
  const url = parseHttpUrl(tab?.url);
  if (tab?.cookieDomain === true) {
    const context = {
      tabId: tab.id,
      url: tab.url,
      origin: url?.origin,
      cookieStoreId,
      incognito: tab.incognito,
      cookieDomain: true,
      anchorTabId: tab.anchorTabId
    };
    if (!isOperationContext(context)) {
      throw new Error(t("The operation requires a complete verified target."));
    }
    return Object.freeze(context);
  }
  if (!Number.isInteger(tab?.id) || tab.id < 0 || !url) {
    throw new Error(t("Select an http:// or https:// tab before changing site data."));
  }

  return Object.freeze({
    tabId: tab.id,
    url: tab.url,
    origin: url.origin,
    cookieStoreId: String(cookieStoreId || ""),
    incognito: Boolean(tab.incognito)
  });
}

export async function assertOperationContext(context) {
  if (!isOperationContext(context)) {
    throw new Error(t("The operation target is unavailable. Refresh and try again."));
  }

  const tabId = context.cookieDomain ? context.anchorTabId : context.tabId;
  const tab = await callChrome("tabs.get", tabId);
  if (!context.cookieDomain && parseHttpUrl(tab?.url)?.origin !== context.origin) {
    throw new Error(t("The target tab changed sites. Refresh and try again."));
  }
  if (!tab || Boolean(tab.incognito) !== context.incognito) {
    throw new Error(t("The target tab changed browsing modes. Refresh and try again."));
  }
  if (context.cookieStoreId) {
    const stores = await callChrome("cookies.getAllCookieStores");
    const store = stores.find((item) => item.tabIds?.includes(tabId));
    if (store?.id !== context.cookieStoreId) {
      throw new Error(t("The target cookie store changed. Refresh and try again."));
    }
  }
  if (context.cookieDomain) {
    const intent = await getAllSitesAccessIntent();
    if (!intent.enabled || !(await hasAllSitesPermission())) {
      throw new Error(t("Site permission is required for this page."));
    }
  }
  return context;
}

export async function reloadOperationTarget(context) {
  if (context?.cookieDomain) return false;
  try {
    await assertOperationContext(context);
    await callChrome("tabs.reload", context.tabId);
    return true;
  } catch {
    // A completed mutation must not reload a newly navigated page or become a failure.
    return false;
  }
}

export function getUndoUnavailableReason(snapshot, tab, cookieStoreId = "") {
  if (!snapshot) {
    return t("This change can no longer be undone in this browser session.");
  }
  if (snapshot.legacyUnverified) {
    return t("This older change has no operation journal and cannot be safely undone.");
  }
  const target = snapshot.target;
  if (!isOperationContext(target)) {
    return t("This older change has no verified target information and cannot be undone.");
  }
  if (parseHttpUrl(tab?.url)?.origin !== target.origin) {
    return t`Undo is only available for ${target.origin}.`;
  }
  if (Boolean(tab?.incognito) !== target.incognito) {
    return t("Switch to the original browsing mode before undoing this change.");
  }
  if (snapshot.storageType === "session" && tab?.id !== target.tabId) {
    return t`Session Storage undo requires the original tab (${target.tabId}).`;
  }
  if (snapshot.itemKind === "cookie") {
    const cookie = snapshot.raw;
    const hostname = parseHttpUrl(target.url).hostname;
    const domain = cookie?.domain?.replace(/^\./, "");
    const exactDomain = target.cookieDomain || tab?.cookieDomain;
    const validDomain = domain && (hostname === domain
      || (!exactDomain && !cookie.hostOnly && hostname.endsWith(`.${domain}`)));
    if (!target.cookieStoreId || cookie?.storeId !== target.cookieStoreId || !validDomain || !cookie.path?.startsWith("/")) {
      return t("This change has incomplete cookie target information and cannot be undone.");
    }
    if (cookieStoreId !== target.cookieStoreId) {
      return t("Switch to the original cookie store before undoing this change.");
    }
  } else if (target.cookieDomain || tab?.cookieDomain || !["local", "session"].includes(snapshot.storageType)
      || snapshot.raw?.origin !== target.origin) {
    return t("This change has incomplete storage target information and cannot be undone.");
  }
  return "";
}

function isOperationContext(context) {
  const url = parseHttpUrl(context?.url);
  if (!url || url.origin !== context.origin || typeof context.incognito !== "boolean"
      || typeof context.cookieStoreId !== "string") {
    return false;
  }
  if (context.cookieDomain === true) {
    return context.tabId === null && Number.isInteger(context.anchorTabId) && context.anchorTabId >= 0
      && Boolean(context.cookieStoreId) && context.url === `https://${url.host}/`;
  }
  return Number.isInteger(context.tabId) && context.tabId >= 0;
}
