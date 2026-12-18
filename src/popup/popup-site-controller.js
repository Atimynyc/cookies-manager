import { callChrome } from "../shared/chrome-call.js";
import { getActiveTab, hasAllSitesPermission, hasSitePermission, openSidePanel, reloadTab, watchCookieChanges } from "../shared/cookie-api.js";
import { t } from "../shared/i18n.js";
import { assertOperationContext, createOperationContext } from "../shared/operation-context.js";
import { requestConfirmedAllSitesPermission, requestConfirmedSitePermission } from "../shared/site-access-permission.js";
import {
  ALL_SITES_ACCESS_GENERATION_KEY,
  ALL_SITES_ACCESS_KEY,
  SITE_ACCESS_CONSENTS_KEY,
  getAllSitesAccessIntent,
  getSiteAccessConsentStorageKey,
  hasSiteAccessConsent,
  isAllSitesAccessStorageChange
} from "../shared/settings-store.js";
import { getSiteOrigin, isSupportedPageUrl, parseHttpUrl } from "../shared/url.js";
import { getBrowsableSites, readCookieChanges, readSiteDataRows, resolveCookieStoreId } from "./popup-data-service.js";
import { cancelDialogFromBackdrop } from "./popup-dialogs.js";
import { createSitePicker } from "./popup-site-picker.js";

export function createSiteController({ surface, requestPermissionButton, view }) {
  const site = {
    tab: null,
    activeTab: null,
    allSitesBrowsing: false,
    browsingStoreId: "",
    siteGroups: [],
    selectedSite: null,
    cookieStoreId: "",
    ignoreCookieChangesUntil: 0,
    sitePermissionGranted: false,
    siteAccessConsentGranted: false
  };

  let refreshRequestId = 0;
  let cookieRefreshTimer = 0;
  let cookieRowsReady = false;
  let pendingCookieNames = new Set();
  let readingCookies = false;
  let pickerRefreshTimer = 0;
  let pickerRequestId = 0;
  let tabRefreshTimer = 0;
  let sitePermissionRequestPending = false;
  let siteAccessRefreshPending = false;
  let siteAccessStateChecks = 0;
  let dismissedSiteAccessOrigin = "";

  const elements = {
    requestPermissionButton,
    siteAccessDialog: document.querySelector("#siteAccessDialog"),
    siteAccessDialogDetail: document.querySelector("#siteAccessDialogDetail"),
    siteAccessDialogError: document.querySelector("#siteAccessDialogError"),
    siteAccessDialogAllSitesButton: document.querySelector("#siteAccessDialogAllSitesButton"),
    siteAccessDialogAllowButton: document.querySelector("#siteAccessDialogAllowButton"),
    siteAccessDialogCancelButton: document.querySelector("#siteAccessDialogCancelButton"),
    allSitesAccessDialog: document.querySelector("#allSitesAccessDialog"),
    allSitesAccessDialogError: document.querySelector("#allSitesAccessDialogError"),
    allSitesAccessDialogConfirmButton: document.querySelector("#allSitesAccessDialogConfirmButton"),
    allSitesAccessDialogCancelButton: document.querySelector("#allSitesAccessDialogCancelButton"),
  };
  const sitePicker = createSitePicker({ onSelect: switchToSelectedSite });

  function bindEvents() {
    elements.siteAccessDialogAllowButton.addEventListener("click", (event) => {
      event.preventDefault();
      void requestCurrentSitePermission();
    });
    elements.siteAccessDialogAllSitesButton.addEventListener("click", () => showAllSitesAccessDialog());
    elements.allSitesAccessDialogConfirmButton.addEventListener("click", () => {
      // Invoke the native permission request directly from this second confirmation click.
      void requestCurrentSitePermission({ allSites: true });
    });
    elements.requestPermissionButton.addEventListener("click", () => showSiteAccessDialog(site.tab?.url, { force: true }));
    elements.siteAccessDialog.addEventListener("close", () => {
      if (elements.allSitesAccessDialog.open && elements.allSitesAccessDialog.dataset.source !== "settings") {
        elements.allSitesAccessDialog.close("cancel");
      }
      if (elements.siteAccessDialog.returnValue !== "allow") elements.requestPermissionButton.focus();
    });
    elements.allSitesAccessDialog.addEventListener("close", () => {
      if (sitePermissionRequestPending) return;
      if (elements.allSitesAccessDialog.dataset.source === "settings") document.querySelector("#settingsButton").focus();
      else if (elements.siteAccessDialog.open) elements.siteAccessDialogAllSitesButton.focus();
    });
    for (const dialog of [elements.siteAccessDialog, elements.allSitesAccessDialog]) {
      dialog.addEventListener("cancel", (event) => {
        if (sitePermissionRequestPending) event.preventDefault();
      });
      dialog.addEventListener("click", (event) => {
        if (!sitePermissionRequestPending) cancelDialogFromBackdrop(event);
      });
    }
    chrome.permissions.onAdded.addListener(refreshSiteAccess);
    chrome.permissions.onRemoved.addListener((permissions) => {
      if (permissions.origins?.some(origin => origin === "<all_urls>" || origin.endsWith("://*/*"))) {
        void refreshAfterAllSitesDisabled();
      } else refreshSiteAccess();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[ALL_SITES_ACCESS_KEY]?.newValue === false) {
        void refreshAfterAllSitesDisabled(changes);
        return;
      }
      if (area === "local" && (isAllSitesAccessStorageChange(changes) || changes[SITE_ACCESS_CONSENTS_KEY] || changes[getSiteAccessConsentStorageKey(site.tab?.url)])) {
        refreshSiteAccess();
      }
    });
    chrome.tabs.onActivated.addListener(({ windowId }) => {
      if ((surface === "sidepanel" || site.allSitesBrowsing) && windowId === site.activeTab?.windowId) {
        scheduleSiteRefresh();
      }
    });
    chrome.tabs.onUpdated.addListener((tabId, changes) => {
      const lifecycleChanged = Object.hasOwn(changes, "discarded") || Object.hasOwn(changes, "frozen")
        || (site.tab?.status === "loading" && changes.status === "complete");
      if (lifecycleChanged && tabId === site.tab?.id && view.dataView !== "cookies") {
        scheduleSiteRefresh();
        return;
      }
      const targetTab = tabId === site.tab?.id || tabId === site.activeTab?.id;
      const opensSelectedDomain = site.tab?.cookieDomain && changes.url &&
        parseHttpUrl(changes.url)?.hostname === parseHttpUrl(site.tab.url)?.hostname;
      if (changes.url && (targetTab || opensSelectedDomain)) {
        scheduleSiteRefresh();
        return;
      }
      if (changes.title || Object.hasOwn(changes, "favIconUrl")) {
        if (tabId === site.activeTab?.id) Object.assign(site.activeTab, changes);
        if (tabId === site.tab?.id) {
          Object.assign(site.tab, changes);
          view.renderHeader(site.tab);
        }
      } else if (!changes.url) return;
      schedulePickerRefresh();
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      if (tabId === site.tab?.id || tabId === site.activeTab?.id) scheduleSiteRefresh();
      else schedulePickerRefresh();
    });
    chrome.tabs.onCreated.addListener(schedulePickerRefresh);
  }

  async function refreshData({ preserveStatus = false } = {}) {
    window.clearTimeout(cookieRefreshTimer);
    cookieRefreshTimer = 0;
    cookieRowsReady = false;
    pendingCookieNames.clear();
    window.clearTimeout(pickerRefreshTimer);
    pickerRefreshTimer = 0;
    view.rememberEditorDraft();
    const requestId = ++refreshRequestId;
    const isCurrent = () => requestId === refreshRequestId;
    const previousSelection = site.selectedSite;
    let refreshCurrentPicker = false;
    view.setLoading(true);
    if (!preserveStatus) view.clearStatus();
    site.sitePermissionGranted = false;
    site.siteAccessConsentGranted = false;
    view.renderViewChrome();

    try {
      const activeTab = await getActiveTab();
      if (!isCurrent()) return;
      const [browsing, activeStoreId] = await Promise.all([
        canBrowseAllSites(),
        previousSelection ? null : resolveCookieStoreId(activeTab)
      ]);
      if (!isCurrent()) return;
      const sites = browsing && previousSelection ? await loadBrowsableSites(activeTab, requestId) : null;
      if (!isCurrent()) {
        return;
      }
      const allSitesBrowsing = previousSelection ? Boolean(sites) : browsing;
      const storeId = allSitesBrowsing ? (sites?.storeId ?? activeStoreId) : "";
      const groups = sites?.groups ?? (allSitesBrowsing ? getCurrentSiteGroups(activeTab, storeId) : []);
      let selected = previousSelection && previousSelection.storeId === storeId && groups.flat().find(option =>
        option.key === previousSelection.key && getSiteOrigin(option.tab.url) === previousSelection.origin
      );
      if (!selected) {
        selected = await retainSleepingSite(previousSelection, site.tab, storeId, groups);
        if (!isCurrent()) return;
      }
      site.activeTab = activeTab;
      site.allSitesBrowsing = allSitesBrowsing;
      site.browsingStoreId = storeId;
      site.siteGroups = groups;
      refreshCurrentPicker = !previousSelection && Boolean(storeId);
      // Keep a selected cookie domain available after deleting its last cookie so Undo remains reachable.
      if (!selected && site.browsingStoreId && previousSelection?.key.startsWith("cookie:")
        && previousSelection.storeId === site.browsingStoreId && site.tab?.cookieDomain
        && site.tab.url === previousSelection.url) {
        const host = new URL(previousSelection.url).hostname;
        const opened = site.siteGroups.slice(0, 2).flat().find(option => new URL(option.tab.url).hostname === host);
        selected = {
          key: previousSelection.key,
          tab: { ...site.tab, anchorTabId: activeTab.id }
        };
        if (opened) {
          selected = opened;
        } else {
          site.siteGroups[2].push(selected);
          site.siteGroups[2].sort((left, right) => left.key.localeCompare(right.key));
        }
      }
      site.selectedSite = getSelectedSiteReference(selected);
      const tab = selected?.tab || activeTab;
      const previousTarget = site.tab ? `${site.tab.id}:${site.tab.url}` : "";
      const nextTarget = tab ? `${tab.id}:${tab.url}` : "";
      if (getSiteOrigin(site.tab?.url) !== getSiteOrigin(tab?.url)) dismissedSiteAccessOrigin = "";
      site.tab = tab;
      if (previousTarget !== nextTarget) {
        closeSiteAccessDialogs("cancel");
        site.cookieStoreId = "";
        view.resetTargetRows();
      }
      view.setActiveTabIncognito(activeTab?.incognito);
      site.cookieStoreId = "";
      view.renderHeader(tab);
      renderSiteOptions();

      const supportedPage = Boolean(tab?.url && isSupportedPageUrl(tab.url));
      await view.restoreLastViewedSiteData(tab?.url, isCurrent);
      if (!isCurrent()) {
        return;
      }
      view.renderViewChrome();
      const dataView = view.getCurrentView();

      if (!supportedPage) {
        view.renderHeader(tab);
        view.showRows([], t("This page is not supported"), { clearSelection: true });
        view.showStatus(dataView.unsupportedMessage, "error");
        return;
      }

      const [sitePermissionGranted, siteAccessConsentGranted] = await Promise.all([
        safeHasSitePermission(tab.url),
        safeHasSiteAccessConsent(tab.url)
      ]);
      if (!isCurrent()) {
        return;
      }
      site.sitePermissionGranted = sitePermissionGranted;
      site.siteAccessConsentGranted = siteAccessConsentGranted;
      if (!sitePermissionGranted || !siteAccessConsentGranted) {
        site.cookieStoreId = "";
        view.renderHeader(tab);
        view.showRows([], t("Site permission is required for this page."), { clearSelection: true });
        showSiteAccessDialog(tab.url);
        return;
      }

      if (elements.siteAccessDialog.open && getSiteOrigin(elements.siteAccessDialog.dataset.url) === getSiteOrigin(tab.url)) {
        closeSiteAccessDialogs("allow");
      }
      const cookieStoreId = site.browsingStoreId || (activeStoreId ?? await resolveCookieStoreId(tab));
      if (!isCurrent()) {
        return;
      }
      site.cookieStoreId = cookieStoreId;
      if (view.dataView === "cookies" && tab.incognito && !cookieStoreId) {
        throw new Error(dataView.readErrorMessage);
      }
      const storageUnavailable = getStorageUnavailableMessage(tab);
      const rows = tab.unavailable || storageUnavailable ? [] : await readSiteDataRows(tab, view.dataView, site.cookieStoreId);
      if (!isCurrent()) {
        return;
      }
      view.showRows(rows, storageUnavailable || dataView.emptyMessage, { reconcileSelection: true });
      cookieRowsReady = view.dataView === "cookies" && !tab.unavailable;
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      view.showRows([], view.getCurrentView().unavailableMessage);
      await handleReadError(error, requestId);
    } finally {
      if (isCurrent()) {
        view.setLoading(false);
        if (refreshCurrentPicker) void refreshCurrentSiteGroups(site.activeTab, requestId);
        scheduleCookieSync();
      }
    }
  }

  function renderSiteOptions() {
    sitePicker.render({
      siteGroups: site.siteGroups,
      key: site.selectedSite?.key || "current",
      visible: site.allSitesBrowsing,
      disabled: view.busy || view.loading
    });
  }

  function switchToSelectedSite(selected) {
    if (view.busy || view.loading || !site.allSitesBrowsing) return;
    site.selectedSite = getSelectedSiteReference(selected);
    void refreshData();
  }

  function getSelectedSiteReference(selected) {
    if (!selected || selected.key === "current") return null;
    return {
      key: selected.key,
      origin: getSiteOrigin(selected.tab.url),
      url: selected.tab.url,
      storeId: site.browsingStoreId
    };
  }

  async function canBrowseAllSites() {
    try {
      return (await getAllSitesAccessIntent()).enabled && await hasAllSitesPermission();
    } catch {
      return false;
    }
  }

  async function loadBrowsableSites(activeTab, requestId) {
    const sites = await getBrowsableSites(activeTab).catch(() => ({ groups: [], storeId: "" }));
    return requestId === refreshRequestId && await canBrowseAllSites() ? sites : null;
  }

  function getCurrentSiteGroups(activeTab, storeId) {
    const current = isSupportedPageUrl(activeTab?.url) ? [{ key: "current", tab: activeTab }] : [];
    if (storeId && storeId === site.browsingStoreId && activeTab.id === site.activeTab?.id
        && activeTab.url === site.activeTab.url) {
      return [current, site.siteGroups[1], site.siteGroups[2]];
    }
    return [current, [], []];
  }

  async function refreshCurrentSiteGroups(activeTab, requestId) {
    const pickerId = ++pickerRequestId;
    const browsing = await canBrowseAllSites();
    if (requestId !== refreshRequestId || pickerId !== pickerRequestId) return;
    const sites = browsing ? await loadBrowsableSites(activeTab, requestId) : null;
    if (requestId !== refreshRequestId || pickerId !== pickerRequestId) return;
    const sameStore = sites?.storeId === site.browsingStoreId;
    if (site.selectedSite) {
      if (!sameStore) return;
      // A cookie-only domain can lose its last cookie while it is still selected.
      if (!sites.groups.flat().some(option => option.key === site.selectedSite.key)) {
        if (!site.tab.cookieDomain) return;
        sites.groups[2].push({ key: site.selectedSite.key, tab: site.tab });
        sites.groups[2].sort((left, right) => left.key.localeCompare(right.key));
      }
    }
    site.allSitesBrowsing = Boolean(sites);
    site.browsingStoreId = sameStore ? sites.storeId : "";
    site.siteGroups = sameStore ? sites.groups : (sites ? getCurrentSiteGroups(activeTab, "") : []);
    renderSiteOptions();
  }

  async function retainSleepingSite(selection, previousTab, storeId, groups) {
    if (!previousTab || !storeId || selection?.storeId !== storeId || selection.key !== `tab:${previousTab.id}`
        || getSiteOrigin(previousTab.url) !== selection.origin || !(previousTab.discarded || previousTab.frozen)) {
      return null;
    }

    const currentTab = groups[0][0];
    if (currentTab?.tab.id === previousTab.id && getSiteOrigin(currentTab.tab.url) === selection.origin) {
      return currentTab;
    }

    const tab = await callChrome("tabs.get", previousTab.id).catch(() => null);
    const matchesSelection = tab && tab.incognito === previousTab.incognito
      && getSiteOrigin(tab.url) === selection.origin && await resolveCookieStoreId(tab) === storeId;
    // The picker can keep displaying the selected domain while the original tab is unavailable.
    const retained = {
      key: selection.key,
      tab: matchesSelection ? tab : { ...previousTab, unavailable: true }
    };
    groups[1] = [retained, ...groups[1].filter(option => getSiteOrigin(option.tab.url) !== selection.origin)];
    return retained;
  }

  function getStorageUnavailableMessage(tab) {
    if (view.dataView === "cookies") return "";
    if (tab?.unavailable) return t("This tab is sleeping. Open it in Chrome to read its storage.");
    if (tab?.cookieDomain) return t("Open a page on this site to view its Local Storage or Session Storage.");
    if (tab?.discarded) return t("This tab is sleeping. Use Refresh to wake it and read its storage.");
    if (tab?.frozen) return t("This tab is sleeping. Open it in Chrome to read its storage.");
    return "";
  }

  async function handleReadError(error, requestId) {
    const tab = site.tab;
    let message = error?.message || view.getCurrentView().readErrorMessage;
    if (isSupportedPageUrl(tab?.url)) {
      const readTab = view.dataView !== "cookies" && Number.isInteger(tab.id);
      const [alreadyGranted, consentGranted, liveTab] = await Promise.all([
        safeHasSitePermission(tab.url),
        safeHasSiteAccessConsent(tab.url),
        readTab ? callChrome("tabs.get", tab.id).catch(() => null) : null
      ]);
      if (requestId !== refreshRequestId) return;
      site.sitePermissionGranted = alreadyGranted;
      site.siteAccessConsentGranted = consentGranted;
      if (!alreadyGranted || !consentGranted) {
        showSiteAccessDialog(tab.url);
        return;
      }
      if (readTab && getSiteOrigin(liveTab?.url) === getSiteOrigin(tab.url)) {
        const storageUnavailable = getStorageUnavailableMessage(liveTab);
        if (storageUnavailable) {
          site.tab = liveTab;
          view.showUnavailableStorage(storageUnavailable);
          return;
        }
      }
      if (readTab && /Cannot access contents of|Extension manifest must request permission to access/i.test(message)) {
        message = t("Chrome blocked access to this page. Open the original website and try again.");
      }
    }

    view.showStatus(message, "error");
  }

  async function safeHasSitePermission(url) {
    try {
      return await hasSitePermission(url);
    } catch {
      return false;
    }
  }

  async function safeHasSiteAccessConsent(url) {
    try {
      return await hasSiteAccessConsent(url);
    } catch {
      return false;
    }
  }

  function refreshSiteAccess() {
    siteAccessRefreshPending = true;
    if (view.busy || sitePermissionRequestPending || siteAccessStateChecks > 0) return;
    siteAccessRefreshPending = false;
    void refreshData({ preserveStatus: true });
  }

  async function refreshAfterAllSitesDisabled(changes) {
    const origin = getSiteOrigin(site.tab?.url);
    const generation = changes?.[ALL_SITES_ACCESS_GENERATION_KEY]?.newValue;
    siteAccessStateChecks += 1;
    try {
      const current = await getAllSitesAccessIntent();
      if (!current.enabled && (!generation || current.generation === generation) && origin === getSiteOrigin(site.tab?.url)) {
        dismissCurrentSiteAccessPrompt({ preserveSettingsConfirmation: true });
      }
    } catch {
      // The permission refresh still checks native permission and consent before reading data.
    } finally {
      siteAccessStateChecks -= 1;
      refreshSiteAccess();
    }
  }

  async function requestCurrentSitePermission({ allSites = false } = {}) {
    const url = elements.siteAccessDialog.dataset.url;
    if ((!allSites && (!url || !isSupportedPageUrl(url))) || view.loading || view.busy || sitePermissionRequestPending
      || (allSites && !elements.allSitesAccessDialog.open)) {
      return;
    }

    sitePermissionRequestPending = true;
    updateSiteAccessRequestButtons();
    elements.siteAccessDialogCancelButton.disabled = true;
    elements.allSitesAccessDialogCancelButton.disabled = true;
    const errorElement = allSites ? elements.allSitesAccessDialogError : elements.siteAccessDialogError;
    errorElement.hidden = true;
    const showError = (message) => {
      errorElement.textContent = message;
      errorElement.hidden = false;
    };
    try {
      const granted = await (allSites
        ? requestConfirmedAllSitesPermission()
        : requestConfirmedSitePermission(url));
      if (!granted) {
        showError(allSites ? t("All-sites access was not allowed.") : t("Site permission is required for this page."));
        return;
      }
      closeSiteAccessDialogs("allow");
      await refreshData();
    } catch (error) {
      showError(error?.message || t("Site permission is required for this page."));
    } finally {
      sitePermissionRequestPending = false;
      elements.siteAccessDialogCancelButton.disabled = false;
      elements.allSitesAccessDialogCancelButton.disabled = false;
      updateSiteAccessRequestButtons();
      flushAccessRefresh();
    }
  }

  function showSiteAccessDialog(url, { force = false } = {}) {
    if (!isSupportedPageUrl(url)) return;
    if (force) dismissedSiteAccessOrigin = "";
    else if (siteAccessStateChecks > 0 || getSiteOrigin(url) === dismissedSiteAccessOrigin) return;
    if (!elements.siteAccessDialog.open || getSiteOrigin(elements.siteAccessDialog.dataset.url) !== getSiteOrigin(url)) {
      if (elements.allSitesAccessDialog.open) elements.allSitesAccessDialog.close("cancel");
      elements.siteAccessDialogError.hidden = true;
    }
    elements.siteAccessDialog.dataset.url = url;
    elements.siteAccessDialogDetail.textContent = getSiteOrigin(url);
    if (!elements.siteAccessDialog.open) {
      elements.siteAccessDialog.returnValue = "cancel";
      elements.siteAccessDialog.showModal();
    }
  }

  function showAllSitesAccessDialog({ source = "site" } = {}) {
    if ((source !== "settings" && !elements.siteAccessDialog.open) || view.loading || view.busy || sitePermissionRequestPending) return;
    if (source === "settings") dismissCurrentSiteAccessPrompt();
    elements.allSitesAccessDialogError.hidden = true;
    if (!elements.allSitesAccessDialog.open) {
      elements.allSitesAccessDialog.dataset.source = source;
      elements.allSitesAccessDialog.returnValue = "cancel";
      elements.allSitesAccessDialog.showModal();
    }
  }

  function dismissCurrentSiteAccessPrompt({ preserveSettingsConfirmation = false } = {}) {
    dismissedSiteAccessOrigin = getSiteOrigin(site.tab?.url);
    if (preserveSettingsConfirmation && elements.allSitesAccessDialog.open && elements.allSitesAccessDialog.dataset.source === "settings") {
      if (elements.siteAccessDialog.open) elements.siteAccessDialog.close("cancel");
    } else closeSiteAccessDialogs("cancel");
  }

  function closeSiteAccessDialogs(result) {
    if (elements.allSitesAccessDialog.open) elements.allSitesAccessDialog.close(result);
    if (elements.siteAccessDialog.open) elements.siteAccessDialog.close(result);
  }

  function updateSiteAccessRequestButtons() {
    const disabled = view.busy || view.loading || sitePermissionRequestPending;
    elements.siteAccessDialogAllowButton.disabled = disabled;
    elements.siteAccessDialogAllSitesButton.disabled = disabled;
    elements.allSitesAccessDialogConfirmButton.disabled = disabled;
  }

  function scheduleSiteRefresh() {
    window.clearTimeout(tabRefreshTimer);
    tabRefreshTimer = window.setTimeout(refreshSiteAccess, 100);
  }

  function schedulePickerRefresh() {
    if (!site.allSitesBrowsing || pickerRefreshTimer) return;
    pickerRefreshTimer = window.setTimeout(() => {
      pickerRefreshTimer = 0;
      void refreshCurrentSiteGroups(site.activeTab, refreshRequestId);
    }, 150);
  }

  function startCookieWatcher() {
    watchCookieChanges((changeInfo) => {
      if (site.browsingStoreId && !pickerRefreshTimer && changeInfo.cookie?.storeId === site.browsingStoreId) {
        const host = changeInfo.cookie.domain.replace(/^\./, "");
        const listed = site.siteGroups.flat().find(option => new URL(option.tab.url).hostname === host);
        if ((!changeInfo.removed && !listed) || (changeInfo.removed && listed?.tab.cookieDomain && changeInfo.cause !== "overwrite")) {
          schedulePickerRefresh();
        }
      }
      if (
        view.dataView !== "cookies" ||
        !site.sitePermissionGranted ||
        !site.siteAccessConsentGranted ||
        site.tab?.unavailable ||
        (site.tab?.incognito && !site.cookieStoreId) ||
        (site.cookieStoreId && changeInfo.cookie?.storeId !== site.cookieStoreId) ||
        !isWatchedCookie(changeInfo.cookie)
      ) {
        return;
      }

      pendingCookieNames.add(changeInfo.cookie.name);
      scheduleCookieSync();
    });
  }

  function scheduleCookieSync() {
    // Do not restart the timer on every write: continuous traffic must still make progress.
    if (!cookieRowsReady || cookieRefreshTimer || readingCookies || !pendingCookieNames.size || view.loading || view.busy) return;
    const delay = Math.max(150, site.ignoreCookieChangesUntil - Date.now());
    cookieRefreshTimer = window.setTimeout(syncCookies, delay);
  }

  async function syncCookies() {
    cookieRefreshTimer = 0;
    if (!cookieRowsReady || siteAccessStateChecks || siteAccessRefreshPending || view.loading || view.busy) return;
    if (Date.now() < site.ignoreCookieChangesUntil) {
      scheduleCookieSync();
      return;
    }
    const requestId = refreshRequestId;
    const names = pendingCookieNames;
    pendingCookieNames = new Set();
    readingCookies = true;
    try {
      // Let Chrome resolve overwrites, path visibility and partition scope, not the event payload.
      const changes = await readCookieChanges(site.tab, site.cookieStoreId, names);
      if (requestId !== refreshRequestId || view.dataView !== "cookies") return;
      if (view.busy || Date.now() < site.ignoreCookieChangesUntil) {
        for (const name of names) pendingCookieNames.add(name);
        return;
      }
      if (site.sitePermissionGranted && site.siteAccessConsentGranted && !siteAccessStateChecks) {
        view.applyCookieChanges(changes);
      }
    } catch (error) {
      if (requestId === refreshRequestId) view.showStatus(error?.message || view.getCurrentView().readErrorMessage, "error");
    } finally {
      readingCookies = false;
      scheduleCookieSync();
    }
  }

  function suppressCookieWatcher(duration = 1500) {
    site.ignoreCookieChangesUntil = Date.now() + duration;
  }

  function isWatchedCookie(cookie) {
    if (!cookie || !site.tab?.url) {
      return false;
    }

    try {
      const host = new URL(site.tab.url).hostname;
      const domain = String(cookie.domain || "").replace(/^\./, "");
      return host === domain || (!site.tab.cookieDomain && !cookie.hostOnly && host.endsWith(`.${domain}`));
    } catch {
      return false;
    }
  }

  async function reloadCurrentPage() {
    if (view.busy || view.loading) {
      return;
    }
    if (view.dataView !== "cookies" && site.tab?.discarded && !site.tab.unavailable) {
      await wakeStorageTab(site.tab);
      return;
    }
    if (site.selectedSite) {
      await refreshData({ preserveStatus: true });
      return;
    }
    if (!Number.isInteger(site.tab?.id)) return;

    const tabId = site.tab.id;
    try {
      await reloadTabAndWait(tabId);
      if (surface === "sidepanel" && site.tab?.id === tabId) {
        await refreshData({ preserveStatus: true });
      }
    } catch (error) {
      view.showStatus(error?.message || t("Refresh data"), "error");
    }
  }

  async function wakeStorageTab(tab) {
    view.setBusy(true);
    try {
      const target = createOperationContext(tab, site.cookieStoreId);
      await assertOperationContext(target);
      const liveTab = await callChrome("tabs.get", tab.id);
      if (liveTab.url !== target.url) {
        throw new Error(t("The target tab changed sites. Refresh and try again."));
      }
      const canRead = await safeHasSitePermission(target.url) && await safeHasSiteAccessConsent(target.url)
        && (!site.selectedSite || await canBrowseAllSites());
      if (!canRead) {
        await refreshData();
        return;
      }
      if (liveTab.discarded && !(await reloadTabAndWait(tab.id))) {
        view.showStatus(t("This tab is sleeping. Open it in Chrome to read its storage."), "warning");
        return;
      }
      await refreshData();
    } catch (error) {
      view.showStatus(error?.message || view.getCurrentView().readErrorMessage, "error");
    } finally {
      view.setBusy(false);
    }
  }

  async function reloadTabAndWait(tabId) {
    if (!chrome.tabs?.onUpdated) {
      await reloadTab(tabId);
      return true;
    }

    let finish;
    const loaded = new Promise(resolve => { finish = resolve; });
    const onUpdated = (id, changes) => {
      if (id === tabId && changes.status === "complete") finish(true);
    };
    const onRemoved = (id) => {
      if (id === tabId) finish(false);
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    const timer = window.setTimeout(() => finish(false), 10000);
    try {
      await reloadTab(tabId);
      return await loaded;
    } finally {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      window.clearTimeout(timer);
    }
  }

  async function openCurrentSidePanel() {
    try {
      await openSidePanel(site.activeTab?.id);
      view.showStatus(t("Opened side panel."), "success");
    } catch (error) {
      view.showStatus(error?.message || t("Failed to open side panel."), "error");
    }
  }

  function handleSettingsPermissionRequest(pending) {
    if (pending) dismissCurrentSiteAccessPrompt();
    sitePermissionRequestPending = pending;
    if (!pending) flushAccessRefresh();
  }

  function flushAccessRefresh() {
    if (siteAccessRefreshPending) refreshSiteAccess();
    scheduleCookieSync();
  }

  return {
    get tab() { return site.tab; },
    get cookieStoreId() { return site.cookieStoreId; },
    get hasSelectedSite() { return Boolean(site.selectedSite); },
    get canAccessSite() { return site.sitePermissionGranted && site.siteAccessConsentGranted; },
    bindEvents,
    flushAccessRefresh,
    getStorageUnavailableMessage,
    handleSettingsPermissionRequest,
    openCurrentSidePanel,
    refreshData,
    refreshSiteAccess,
    reloadCurrentPage,
    renderSiteOptions,
    showAllSitesAccessDialog,
    startCookieWatcher,
    suppressCookieWatcher,
    updateSiteAccessRequestButtons
  };
}
