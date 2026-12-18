import { t, initializeI18n, localizeDocument, onLanguageChanged } from "../shared/i18n.js";
import { createSettingsController } from "./popup-settings.js";
import { createSiteController } from "./popup-site-controller.js";
import { initializeOverlayScrollbars } from "./popup-overlay-scrollbars.js";
import {
  FAVORITE_SITE_DATA_IDS_KEY,
  getFavoriteSiteDataIds,
  getLastViewedSiteData,
  getPreferences,
  normalizeLastViewedSiteData,
  setFavoriteSiteDataId,
  saveLastViewedSiteData,
  savePreferences
} from "../shared/settings-store.js";
import {
  makeFavoriteItemId,
  normalizeFavoriteItemIds,
  sortFavoriteRowsFirst,
  sortRowsByName
} from "../shared/favorites.js";
import {
  getCookieJson,
  getCookieSearchText,
  toCookieRow
} from "../shared/cookie-format.js";
import {
  getStorageJson,
  getStorageSearchText,
  getStorageTypeLabel,
  toStorageRow
} from "../shared/storage-format.js";
import { getDisplayHost, getSiteOrigin, getTabFaviconUrl, isSupportedPageUrl } from "../shared/url.js";
import { getAutoValueToolOutput } from "../shared/value-tools.js";
import { createCookiePair, createStoragePair } from "../shared/pair-parser.js";
import { runOperation } from "../shared/operation-client.js";
import { operationItemsFromSiteDataRows, operationToBatchResult } from "../shared/operation-presentation.js";
import { getSiteDataItemId } from "../shared/item-identity.js";
import { assertOperationContext, createOperationContext, reloadOperationTarget } from "../shared/operation-context.js";
import {
  getBatchOperationCounts
} from "../shared/operation-result.js";
import {
  clampColumnWidth,
  COLUMN_CSS_VARS,
  COLUMN_WIDTHS_VERSION,
  DATA_VIEWS,
  DEFAULT_COLUMN_WIDTHS,
  MIN_COLUMN_WIDTHS,
  migrateColumnWidths,
  normalizeValueToolMode,
  VALUE_TOOL_DEFINITIONS
} from "./popup-config.js";
import {
  mergeCookieRows,
  readAllSiteDataRows,
  readSiteDataRows,
  toTargetTab
} from "./popup-data-service.js";
import { cancelDialogFromBackdrop, createDialogController } from "./popup-dialogs.js";
import { createClipboardFeedback, createStatusController, showClearFeedback, writeClipboard } from "./popup-feedback.js";
import { playMotion } from "./popup-motion.js";
import { animateFilterRows, animateRefresh, animateViewChange, captureFilterRows, showUndoFeedback } from "./popup-table-motion.js";
import { renderDataTable } from "./popup-table-view.js";
import { createHistoryView } from "./popup-history-view.js";
import { createPopupHistoryController } from "./popup-history-controller.js";
import { createPopupItemActionsController } from "./popup-item-actions-controller.js";
import { createPopupWorkbenchController } from "./popup-workbench-controller.js";
import { createEditorDraftStore, getEditorDraftKey, getEditorRowSignature } from "./popup-editor-drafts.js";
import { createOperationsView } from "./popup-operations-view.js";

const state = {
  get tab() { return siteController.tab; },
  get cookieStoreId() { return siteController.cookieStoreId; },
  dataView: "cookies",
  rows: [],
  selectedId: "",
  siteOrigin: null,
  rememberedSelectedIds: normalizeLastViewedSiteData(null).selectedIds,
  selectedIds: new Set(),
  favoriteItemIds: new Set(),
  searchQuery: "",
  selectedOnly: false,
  selectedSearchQuery: "",
  nameSortDirections: {
    cookies: "none",
    localStorage: "none",
    sessionStorage: "none"
  },
  autoRefreshPage: false,
  valueToolMode: "none",
  columnWidths: [...DEFAULT_COLUMN_WIDTHS],
  recentChanges: [],
  undoSnapshots: new Map(),
  unreadHistoryIds: new Set(),
  selectedHistoryId: "",
  activeDetailView: "details",
  activeValueView: "raw",
  toolOutputText: "",
  toolOutputTitle: "",
  emptyMessage: t("No cookies for this page"),
  loading: false,
  busy: false
};

const COPY_MODES = Object.freeze({
  get value() { return t("Copy value"); },
  get pair() { return t("Copy name=value"); },
  get json() { return t("Copy JSON"); }
});

const VALUE_WORKSPACE_DEFAULT_HEIGHT = 146;
const VALUE_WORKSPACE_FOOTER_HEIGHT = 34;
const VALUE_WORKSPACE_MAX_HEIGHT = 360;

let lastViewedSavePromise = Promise.resolve();
let selectedCopyMode = "value";
let renderedEditor = null;
const editorDrafts = createEditorDraftStore();
const pendingFavoriteIds = new Set();

const elements = {
  hostLabel: document.querySelector("#hostLabel"),
  siteIcon: document.querySelector("#siteIcon"),
  dataViewButtons: Array.from(document.querySelectorAll(".data-switch button[data-view]")),
  searchInput: document.querySelector("#searchInput"),
  searchCount: document.querySelector("#searchCount"),
  tableWrap: document.querySelector(".table-wrap"),
  refreshScan: document.querySelector(".refresh-scan"),
  refreshControl: document.querySelector("#refreshControl"),
  refreshButton: document.querySelector("#refreshButton"),
  openSidePanelButton: document.querySelector("#openSidePanelButton"),
  autoRefreshToggle: document.querySelector("#autoRefreshToggle"),
  siteAccessState: document.querySelector("#siteAccessState"),
  requestPermissionButton: document.querySelector("#requestPermissionButton"),
  statusBar: document.querySelector("#statusBar"),
  statusMessage: document.querySelector("#statusMessage"),
  closeStatusButton: document.querySelector("#closeStatusButton"),
  copyAnnouncement: document.querySelector("#copyAnnouncement"),
  selectionCount: document.querySelector("#selectionCount"),
  selectionCountLabel: document.querySelector("#selectionCountLabel"),
  batchActions: document.querySelector("#batchActions"),
  selectAllCheckbox: document.querySelector("#selectAllCheckbox"),
  batchEditButton: document.querySelector("#batchEditButton"),
  batchDeleteButton: document.querySelector("#batchDeleteButton"),
  exportButton: document.querySelector("#exportButton"),
  importButton: document.querySelector("#importButton"),
  profilesButton: document.querySelector("#profilesButton"),
  clearSiteDataButton: document.querySelector("#clearSiteDataButton"),
  nameSortHeader: document.querySelector(".name-sort-header"),
  nameSortButton: document.querySelector("#nameSortButton"),
  nameSortLabel: document.querySelector("#nameSortLabel"),
  cookieTableBody: document.querySelector("#cookieTableBody"),
  loadingState: document.querySelector("#loadingState"),
  emptyState: document.querySelector("#emptyState"),
  detailPane: document.querySelector(".detail-pane"),
  historyViewButton: document.querySelector("#historyViewButton"),
  historyCountBadge: document.querySelector("#historyCountBadge"),
  detailsView: document.querySelector("#detailsView"),
  historyPanel: document.querySelector("#historyPanel"),
  detailPlaceholder: document.querySelector("#detailPlaceholder"),
  cookieEditor: document.querySelector("#cookieEditor"),
  editorName: document.querySelector("#editorName"),
  editorLocation: document.querySelector("#editorLocation"),
  editorFavoriteButton: document.querySelector("#editorFavoriteButton"),
  editorChips: document.querySelector("#editorChips"),
  valueInput: document.querySelector("#valueInput"),
  valueWorkspace: document.querySelector(".value-workspace"),
  valueViewSwitch: document.querySelector("#valueViewSwitch"),
  valueViewLabel: document.querySelector("#valueViewLabel"),
  valueViewToggleButton: document.querySelector("#valueViewToggleButton"),
  valueViewToggleIcon: document.querySelector("#valueViewToggleIcon"),
  expirationEditorCell: document.querySelector("#expirationEditorCell"),
  expirationInput: document.querySelector("#expirationInput"),
  valueToolsControl: document.querySelector("#valueToolsControl"),
  valueToolsButton: document.querySelector("#valueToolsButton"),
  valueToolsMenu: document.querySelector("#valueToolsMenu"),
  valueToolButtons: Array.from(document.querySelectorAll("#valueToolsMenu [data-value-tool]")),
  toolOutput: document.querySelector("#toolOutput"),
  toolOutputBody: document.querySelector("#toolOutputBody"),
  metaDomainLabel: document.querySelector("#metaDomainLabel"),
  metaDomain: document.querySelector("#metaDomain"),
  metaPathLabel: document.querySelector("#metaPathLabel"),
  metaPath: document.querySelector("#metaPath"),
  metaExpiresLabel: document.querySelector("#metaExpiresLabel"),
  metaExpires: document.querySelector("#metaExpires"),
  metaSameSiteLabel: document.querySelector("#metaSameSiteLabel"),
  metaSameSite: document.querySelector("#metaSameSite"),
  metaStoreLabel: document.querySelector("#metaStoreLabel"),
  metaStore: document.querySelector("#metaStore"),
  metaSize: document.querySelector("#metaSize"),
  copyControl: document.querySelector("#copyControl"),
  copyButton: document.querySelector("#copyButton"),
  copyMenuButton: document.querySelector("#copyMenuButton"),
  copyMenu: document.querySelector("#copyMenu"),
  copyModeButtons: Array.from(document.querySelectorAll("#copyMenu [data-copy-mode]")),
  resetButton: document.querySelector("#resetButton"),
  deleteButton: document.querySelector("#deleteButton"),
  saveButton: document.querySelector("#saveButton"),
  confirmDialog: document.querySelector("#confirmDialog"),
  confirmDialogTitle: document.querySelector("#confirmDialogTitle"),
  confirmDialogMessage: document.querySelector("#confirmDialogMessage"),
  confirmDialogDetail: document.querySelector("#confirmDialogDetail"),
  confirmDialogDeleteButton: document.querySelector("#confirmDialogDeleteButton"),
  textInputDialog: document.querySelector("#textInputDialog"),
  textInputDialogForm: document.querySelector("#textInputDialogForm"),
  textInputDialogTitle: document.querySelector("#textInputDialogTitle"),
  textInputDialogFieldLabel: document.querySelector("#textInputDialogFieldLabel"),
  textInputDialogInput: document.querySelector("#textInputDialogInput"),
  textInputDialogError: document.querySelector("#textInputDialogError"),
  textInputDialogSubmitButton: document.querySelector("#textInputDialogSubmitButton"),
  workbenchDialog: document.querySelector("#workbenchDialog"),
  dialogCancelButtons: Array.from(document.querySelectorAll("[data-dialog-cancel]")),
  historyList: document.querySelector("#historyList"),
  historyEmpty: document.querySelector("#historyEmpty"),
  clearHistoryButton: document.querySelector("#clearHistoryButton"),
  historyDetail: document.querySelector("#historyDetail"),
  historyDetailTitle: document.querySelector("#historyDetailTitle"),
  closeHistoryDetailButton: document.querySelector("#closeHistoryDetailButton"),
  historyDetailGrid: document.querySelector("#historyDetailGrid"),
  historyValueDetail: document.querySelector("#historyValueDetail"),
  historyBeforeValue: document.querySelector("#historyBeforeValue"),
  historyAfterValue: document.querySelector("#historyAfterValue"),
  historyDetailNote: document.querySelector("#historyDetailNote")
};

const surface = document.body.dataset.surface;

const dialogController = createDialogController(elements);
const requestDeleteConfirmation = dialogController.requestConfirmation;
const requestTextInput = dialogController.requestTextInput;
const { showStatus, clearStatus } = createStatusController(elements);
const { showCopyFeedback, resetCopyFeedback } = createClipboardFeedback(elements.copyAnnouncement);
const siteController = createSiteController({
  surface,
  requestPermissionButton: elements.requestPermissionButton,
  view: {
    get busy() { return state.busy; },
    get loading() { return state.loading; },
    get dataView() { return state.dataView; },
    clearStatus,
    getCurrentView,
    rememberEditorDraft,
    renderHeader,
    renderViewChrome,
    resetTargetRows,
    restoreLastViewedSiteData,
    setActiveTabIncognito: (incognito) => globalThis.cookieControllerTheme?.setActiveTabIncognito(incognito),
    setBusy,
    setLoading,
    applyCookieChanges,
    showRows: showSiteRows,
    showStatus,
    showUnavailableStorage
  }
});
const { refreshData, suppressCookieWatcher } = siteController;
let historyController;
const historyView = createHistoryView({
  state,
  elements,
  getHistoryItemKind,
  onSelectHistoryView: () => setActiveDetailView("history"),
  onUndo: (changeId) => historyController.undoRecentChange(changeId)
});
const {
  clearHistoryDetail,
  getVisibleRecentChanges,
  renderHistory: renderHistoryChanges,
  updateHistoryButtonState
} = historyView;
function renderHistory() {
  renderHistoryChanges();
  operationsView.render();
}
historyController = createPopupHistoryController({
  state,
  onUndone(changeId, item, target) {
    if (target.tabId !== state.tab?.id || target.url !== state.tab.url) return;
    const entry = [...elements.historyList.children].find(row => row.dataset.changeId === changeId);
    showUndoFeedback(elements.cookieTableBody, [item], entry);
  },
  getCurrentView,
  getHistoryItemKind,
  rememberCurrentSelection,
  clearHistoryDetail,
  renderHistory,
  refreshData,
  suppressCookieWatcher,
  setBusy,
  showStatus,
  clearStatus
});
const itemActions = createPopupItemActionsController({
  state,
  elements,
  getCurrentView,
  isCookieView,
  getSelectedRow,
  getSelectedRows,
  getExpirationDraft,
  hasSelectedItemChanges,
  getRowLocation,
  getRowJson,
  populateExpirationEditor,
  updateValueWorkspaceHeight,
  updateSaveState,
  updateAutoToolOutput,
  prepareRowForSave,
  discardEditorDraft,
  rememberCurrentSelection,
  refreshData,
  loadRecentChanges: historyController.loadRecentChanges,
  suppressCookieWatcher,
  requestDeleteConfirmation,
  requestTextInput,
  setBusy,
  showStatus,
  clearStatus,
  writeClipboard,
  showCopyFeedback,
  resetCopyFeedback
});

const workbenchController = createPopupWorkbenchController({
  dialog: elements.workbenchDialog,
  site: {
    get tab() { return state.tab; },
    get cookieStoreId() { return state.cookieStoreId; },
    get dataView() { return state.dataView; },
    get rows() { return state.rows; },
    get selectedIds() { return state.selectedIds; },
    get autoRefreshPage() { return state.autoRefreshPage; }
  },
  getCurrentView,
  getRowLocation,
  getSelectedRows,
  refreshData,
  suppressCookieWatcher,
  showStatus,
  requestDeleteConfirmation,
  requestTextInput,
  importQuickEntries,
  updateExportSelection
});
const operationsView = createOperationsView({
  tableBody: elements.cookieTableBody,
  state, clearHistoryDetail, renderHistory, loadRecentChanges: historyController.loadRecentChanges, refreshData,
  setBusy, showStatus, requestDeleteConfirmation
});
const refreshOverlayScrollbars = initializeOverlayScrollbars();

export async function initializePopup() {
  await initializeI18n();
  localizeDocument();
  performance.mark("popup:locale");
  measureGlobalActionLabels();
  void document.fonts.ready.then(measureGlobalActionLabels);
  bindEvents();
  const settings = createSettingsController({ onOpen: () => {
    setCopyMenuOpen(false);
    setValueToolsMenuOpen(false);
  }, onRequestAllSitesAccess: () => {
    settings.close();
    siteController.showAllSitesAccessDialog({ source: "settings" });
  }, onSiteAccessChanged: siteController.refreshSiteAccess,
  onSiteAccessRequestStateChange: siteController.handleSettingsPermissionRequest });
  if (globalThis.cookieControllerSettingsReady) {
    queueMicrotask(globalThis.cookieControllerSettingsReady);
  }
  onLanguageChanged(renderLanguage);
  operationsView.initialize();

  void historyController.loadRecentChanges();
  await Promise.all([
    loadPreferences(),
    loadFavoriteSiteDataIds()
  ]);
  performance.mark("popup:preferences");
  document.querySelector(".app-shell").setAttribute("aria-busy", "false");
  siteController.startCookieWatcher();
  await refreshData();
  startFavoriteWatcher();
}

function renderLanguage() {
  rememberEditorDraft();
  localizeDocument();
  siteController.renderSiteOptions();
  measureGlobalActionLabels();
  state.rows = state.rows.map(row => row.type ? toStorageRow(row.raw) : toCookieRow(row.raw));
  state.emptyMessage = siteController.getStorageUnavailableMessage(state.tab) || getCurrentView().emptyMessage;
  renderViewChrome();
  renderHeader(state.tab);
  renderTable();
  renderSelectedItem();
  historyView.localize();
  operationsView.render();
  updateRefreshControlState();
  updateCopyControl();
  updateValueToolControl();
  void workbenchController.localize();
}

async function loadPreferences() {
  try {
    const preferences = await getPreferences();
    state.autoRefreshPage = Boolean(preferences.autoRefreshPage);
    state.valueToolMode = normalizeValueToolMode(preferences.valueToolMode);
    state.columnWidths = migrateColumnWidths(
      preferences.columnWidths,
      preferences.columnWidthsVersion
    );
    elements.autoRefreshToggle.checked = state.autoRefreshPage;
    updateValueToolControl();
    updateRefreshControlState();
    applyColumnWidths();
    if (Number(preferences.columnWidthsVersion) < COLUMN_WIDTHS_VERSION) {
      void savePreferences({
        columnWidths: state.columnWidths,
        columnWidthsVersion: COLUMN_WIDTHS_VERSION
      }).catch(() => {
        // The migrated widths are still applied for the current view.
      });
    }
  } catch {
    state.autoRefreshPage = false;
    state.valueToolMode = "none";
    state.columnWidths = [...DEFAULT_COLUMN_WIDTHS];
    elements.autoRefreshToggle.checked = false;
    updateValueToolControl();
    updateRefreshControlState();
    applyColumnWidths();
  }
}

function bindEvents() {
  elements.siteIcon.addEventListener("load", () => {
    elements.siteIcon.hidden = false;
  });
  elements.siteIcon.addEventListener("error", () => {
    elements.siteIcon.hidden = true;
  });
  for (const button of elements.dataViewButtons) {
    button.addEventListener("click", () => setDataView(button.dataset.view));
  }
  elements.refreshButton.addEventListener("click", () => {
    animateRefresh(elements.refreshButton, elements.refreshScan);
    void siteController.reloadCurrentPage();
  });
  elements.openSidePanelButton.addEventListener("click", siteController.openCurrentSidePanel);
  siteController.bindEvents();
  elements.closeStatusButton.addEventListener("click", clearStatus);
  elements.selectAllCheckbox.addEventListener("change", toggleSelectAllVisible);
  elements.selectionCount.addEventListener("click", toggleSelectedOnly);
  elements.nameSortButton.addEventListener("click", toggleNameSort);
  elements.batchEditButton.addEventListener("click", itemActions.batchEditSelected);
  elements.batchDeleteButton.addEventListener("click", itemActions.batchDeleteSelected);
  elements.clearSiteDataButton.addEventListener("click", () => void clearCurrentSiteData());
  elements.exportButton.addEventListener("click", () => void workbenchController.open("export"));
  elements.importButton.addEventListener("click", () => void workbenchController.open("import"));
  function playSnapshotShutter() {
    playMotion(elements.profilesButton.querySelector(".lucide-camera"), "snapshot-shutter", [
      { transform: "scale(1)" },
      { transform: "scale(.8)", offset: .4 },
      { transform: "scale(1)" }
    ], { duration: 140 });
    playMotion(elements.profilesButton, "snapshot-flash", [
      { backgroundColor: "color-mix(in srgb, var(--primary) 22%, var(--panel))", offset: .25 }
    ]);
  }
  elements.profilesButton.addEventListener("pointerdown", (event) => {
    if (event.isPrimary && event.button === 0 && !elements.profilesButton.disabled) playSnapshotShutter();
  });
  elements.profilesButton.addEventListener("click", (event) => {
    if (event.detail === 0) playSnapshotShutter();
    void workbenchController.open("profiles");
  });
  document.querySelector("#clearSearchButton").addEventListener("click", () => {
    elements.searchInput.value = "";
    elements.searchInput.focus();
    elements.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  elements.searchInput.addEventListener("input", () => {
    const query = elements.searchInput.value.trim().toLowerCase();
    if (state.selectedOnly) {
      state.selectedSearchQuery = query;
    } else {
      state.searchQuery = query;
    }
    renderTable({ filter: true });
  });
  elements.autoRefreshToggle.addEventListener("change", async () => {
    state.autoRefreshPage = elements.autoRefreshToggle.checked;
    updateRefreshControlState();
    await savePreferences({ autoRefreshPage: state.autoRefreshPage });
  });
  elements.cookieEditor.addEventListener("submit", itemActions.saveSelectedItem);
  elements.valueInput.addEventListener("input", () => {
    rememberEditorDraft();
    updateValueWorkspaceHeight();
    updateSaveState();
    updateAutoToolOutput();
  });
  window.addEventListener("resize", updateValueWorkspaceHeight);
  const handleExpirationChange = () => {
    rememberEditorDraft();
    updateExpirationValidity();
    updateSaveState();
  };
  elements.expirationInput.addEventListener("input", handleExpirationChange);
  elements.expirationInput.addEventListener("change", handleExpirationChange);
  elements.resetButton.addEventListener("click", itemActions.resetSelectedItem);
  elements.deleteButton.addEventListener("click", itemActions.deleteSelectedItem);
  elements.editorFavoriteButton.addEventListener("click", () => {
    const row = getSelectedRow();
    if (row) {
      void toggleFavorite(row.id, !isFavorite(row.id));
    }
  });
  elements.copyButton.addEventListener("click", copyUsingSelectedMode);
  elements.copyMenuButton.addEventListener("click", () => setCopyMenuOpen(elements.copyMenu.hidden));
  elements.copyMenuButton.addEventListener("keydown", handleCopyMenuButtonKeydown);
  elements.copyMenu.addEventListener("keydown", handleCopyMenuKeydown);
  for (const button of elements.copyModeButtons) {
    button.addEventListener("click", () => selectCopyMode(button.dataset.copyMode));
  }
  elements.valueToolsButton.addEventListener("click", () => {
    setValueToolsMenuOpen(elements.valueToolsMenu.hidden);
  });
  elements.valueToolsButton.addEventListener("keydown", handleValueToolsButtonKeydown);
  elements.valueToolsMenu.addEventListener("keydown", handleValueToolsMenuKeydown);
  for (const button of elements.valueToolButtons) {
    button.addEventListener("click", () => selectValueTool(button.dataset.valueTool));
  }
  elements.valueViewToggleButton.addEventListener("click", () => {
    setActiveValueView(state.activeValueView === "result" ? "raw" : "result");
  });
  elements.historyViewButton.addEventListener("click", () => {
    setActiveDetailView(state.activeDetailView === "history" ? "details" : "history");
  });
  elements.clearHistoryButton.addEventListener("click", historyController.clearHistory);
  elements.closeHistoryDetailButton.addEventListener("click", clearHistoryDetail);
  for (const dialog of [
    elements.confirmDialog,
    elements.textInputDialog
  ]) {
    dialog.addEventListener("click", cancelDialogFromBackdrop);
  }
  for (const button of elements.dialogCancelButtons) {
    button.addEventListener("click", () => button.closest("dialog")?.close("cancel"));
  }
  document.addEventListener("click", (event) => {
    if (!elements.copyControl.contains(event.target)) {
      setCopyMenuOpen(false);
    }
    if (!elements.valueToolsControl.contains(event.target)) {
      setValueToolsMenuOpen(false);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!elements.copyMenu.hidden) {
        setCopyMenuOpen(false);
        elements.copyMenuButton.focus();
      } else if (!elements.valueToolsMenu.hidden) {
        setValueToolsMenuOpen(false);
        elements.valueToolsButton.focus();
      }
    }
  });
  updateCopyControl();
  updateValueToolControl();
  initializeColumnResizers();
}

function copyUsingSelectedMode() {
  if (state.activeValueView === "result" && state.toolOutputText) {
    void copyToolOutput();
    return;
  }

  void itemActions.copySelected(selectedCopyMode, elements.copyButton);
}

function selectCopyMode(mode) {
  if (!Object.hasOwn(COPY_MODES, mode)) {
    return;
  }

  resetCopyFeedback(elements.copyButton);
  selectedCopyMode = mode;
  updateCopyControl();
  setCopyMenuOpen(false);
  copyUsingSelectedMode();
}

function updateCopyControl() {
  resetCopyFeedback(elements.copyButton);
  const showResult = state.activeValueView === "result" && Boolean(state.toolOutputText);
  const label = showResult ? t("Copy result") : COPY_MODES[selectedCopyMode];
  elements.copyControl.classList.toggle("is-result", showResult);
  elements.copyMenuButton.hidden = showResult;
  if (showResult) {
    setCopyMenuOpen(false);
  }
  elements.copyButton.dataset.copyMode = showResult ? "result" : selectedCopyMode;
  elements.copyButton.dataset.tooltip = label;
  elements.copyButton.setAttribute("aria-label", label);
  for (const button of elements.copyModeButtons) {
    button.setAttribute("aria-checked", String(button.dataset.copyMode === selectedCopyMode));
  }
}

function setCopyMenuOpen(open, focusTarget = "selected") {
  const nextOpen = Boolean(open) && !elements.copyMenuButton.disabled;
  elements.copyMenu.hidden = !nextOpen;
  elements.copyMenuButton.setAttribute("aria-expanded", String(nextOpen));
  if (!nextOpen) {
    return;
  }

  const target = focusTarget === "last"
    ? elements.copyModeButtons.at(-1)
    : elements.copyModeButtons.find((button) => button.dataset.copyMode === selectedCopyMode);
  target?.focus();
}

function handleCopyMenuButtonKeydown(event) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }

  event.preventDefault();
  setCopyMenuOpen(true, event.key === "ArrowUp" ? "last" : "selected");
}

function handleCopyMenuKeydown(event) {
  const currentIndex = elements.copyModeButtons.indexOf(document.activeElement);
  const directions = {
    ArrowDown: 1,
    ArrowUp: -1
  };

  if (Object.hasOwn(directions, event.key)) {
    event.preventDefault();
    const nextIndex = (currentIndex + directions[event.key] + elements.copyModeButtons.length)
      % elements.copyModeButtons.length;
    elements.copyModeButtons[nextIndex].focus();
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    elements.copyModeButtons[event.key === "Home" ? 0 : elements.copyModeButtons.length - 1].focus();
  } else if (event.key === "Tab") {
    setCopyMenuOpen(false);
  }
}

function selectValueTool(mode) {
  const nextMode = normalizeValueToolMode(mode);
  if (nextMode === "none") {
    return;
  }

  state.valueToolMode = nextMode;
  updateValueToolControl();
  setValueToolsMenuOpen(false);
  void savePreferences({ valueToolMode: state.valueToolMode }).catch(() => {
    // The selected tool still runs even if its preference cannot be saved.
  });
  runSelectedValueTool(nextMode);
}

function updateValueToolControl() {
  for (const button of elements.valueToolButtons) {
    button.setAttribute("aria-checked", String(button.dataset.valueTool === state.valueToolMode));
  }
}

function setValueToolsMenuOpen(open, focusTarget = "selected") {
  const nextOpen = Boolean(open) && !elements.valueToolsButton.disabled;
  elements.valueToolsMenu.hidden = !nextOpen;
  elements.valueToolsButton.setAttribute("aria-expanded", String(nextOpen));
  if (!nextOpen) {
    return;
  }

  const selectedButton = elements.valueToolButtons.find(
    (button) => button.dataset.valueTool === state.valueToolMode
  );
  const target = focusTarget === "last"
    ? elements.valueToolButtons.at(-1)
    : selectedButton || elements.valueToolButtons[0];
  target?.focus();
}

function handleValueToolsButtonKeydown(event) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }

  event.preventDefault();
  setValueToolsMenuOpen(true, event.key === "ArrowUp" ? "last" : "selected");
}

function handleValueToolsMenuKeydown(event) {
  const currentIndex = elements.valueToolButtons.indexOf(document.activeElement);
  const directions = {
    ArrowDown: 1,
    ArrowUp: -1
  };

  if (Object.hasOwn(directions, event.key)) {
    event.preventDefault();
    const nextIndex = (currentIndex + directions[event.key] + elements.valueToolButtons.length)
      % elements.valueToolButtons.length;
    elements.valueToolButtons[nextIndex].focus();
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    elements.valueToolButtons[event.key === "Home" ? 0 : elements.valueToolButtons.length - 1].focus();
  } else if (event.key === "Tab") {
    setValueToolsMenuOpen(false);
  }
}

function updateRefreshControlState() {
  const label = !isCookieView() && state.tab?.discarded && !state.tab.unavailable
    ? t("Wake tab and read storage")
    : siteController.hasSelectedSite ? t("Refresh data") : t`Refresh ${t("Current page")}`;
  elements.refreshButton.title = label;
  elements.refreshButton.setAttribute("aria-label", label);
}

function resetTargetRows() {
  state.rows = [];
  state.selectedId = "";
  state.selectedIds.clear();
  renderTable();
  renderSelectedItem();
}

function applyCookieChanges(changes) {
  const rows = mergeCookieRows(state.rows, changes);
  if (rows === state.rows) return;
  showSiteRows(rows, getCurrentView().emptyMessage, { reconcileSelection: true, incremental: true });
}

function showSiteRows(rows, emptyMessage, { clearSelection = false, reconcileSelection = false, incremental = false } = {}) {
  const previousSelection = getSelectedRow();
  state.rows = rows;
  state.emptyMessage = emptyMessage;
  if (clearSelection) state.selectedId = "";
  if (reconcileSelection) {
    if (state.selectedId && !rows.some((row) => row.id === state.selectedId)) {
      state.selectedId = "";
      rememberCurrentSelection();
    }
    pruneSelectedIds();
  }
  renderTable({ incremental });
  if (!incremental || previousSelection !== getSelectedRow()) renderSelectedItem();
}

function showUnavailableStorage(message) {
  state.emptyMessage = message;
  updateRefreshControlState();
}

async function restoreLastViewedSiteData(url, isCurrent) {
  const siteOrigin = getSiteOrigin(url);
  if (state.siteOrigin === siteOrigin) {
    return;
  }

  let lastViewed = normalizeLastViewedSiteData(null);
  try {
    lastViewed = await getLastViewedSiteData(url);
  } catch {
    // A storage failure should not prevent the current site's data from loading.
  }

  if (!isCurrent()) {
    return;
  }

  state.siteOrigin = siteOrigin;
  state.dataView = lastViewed.activeDataView;
  state.rememberedSelectedIds = { ...lastViewed.selectedIds };
  state.selectedId = state.rememberedSelectedIds[state.dataView] || "";
  state.selectedIds.clear();
  state.searchQuery = "";
  state.selectedOnly = false;
  state.selectedSearchQuery = "";
  elements.searchInput.value = "";
  clearToolOutput();
  clearHistoryDetail();
  setActiveDetailView("details");
  renderViewChrome();
  renderHistory();
}

function rememberCurrentSelection() {
  state.rememberedSelectedIds[state.dataView] = state.selectedId;
  persistLastViewedSiteData();
}

function persistLastViewedSiteData() {
  if (!state.siteOrigin) {
    return;
  }

  const siteOrigin = state.siteOrigin;
  const value = {
    activeDataView: state.dataView,
    selectedIds: { [state.dataView]: state.selectedId }
  };
  lastViewedSavePromise = lastViewedSavePromise
    .catch(() => {})
    .then(() => saveLastViewedSiteData(siteOrigin, value))
    .catch(() => {});
}

async function setDataView(view) {
  if (state.busy || !DATA_VIEWS[view] || state.dataView === view) {
    return;
  }

  rememberEditorDraft();
  animateViewChange(
    elements.dataViewButtons.find(button => button.dataset.view === state.dataView),
    elements.dataViewButtons.find(button => button.dataset.view === view),
    [elements.tableWrap, elements.detailsView]
  );
  state.dataView = view;
  state.rows = [];
  state.selectedId = state.rememberedSelectedIds[view] || "";
  state.selectedIds.clear();
  state.searchQuery = "";
  state.selectedOnly = false;
  state.selectedSearchQuery = "";
  elements.searchInput.value = "";
  clearToolOutput();
  clearHistoryDetail();
  setActiveDetailView("details");
  renderViewChrome();
  renderHistory();
  persistLastViewedSiteData();
  await refreshData();
}

async function clearCurrentSiteData() {
  if (state.busy || state.loading || !state.tab?.url || !siteController.canAccessSite) return;
  const target = createOperationContext(state.tab, state.cookieStoreId);
  let rowsByKind;
  setBusy(true);
  clearStatus();
  try {
    await assertOperationContext(target);
    rowsByKind = await readAllSiteDataRows(toTargetTab(target), target.cookieStoreId);
    await assertOperationContext(target);
  } catch (error) {
    showStatus(error?.message || t("Failed to clear site data."), "error");
    setBusy(false);
    return;
  }
  setBusy(false);

  const initialItems = operationItemsFromSiteDataRows(rowsByKind);
  if (initialItems.length === 0) {
    showStatus(t("No site data to clear."), "info");
    return;
  }
  const counts = {
    cookies: rowsByKind.cookies.length,
    localStorage: rowsByKind.localStorage.length,
    sessionStorage: rowsByKind.sessionStorage.length
  };
  const detail = [counts.cookies === 1 ? t`${counts.cookies} cookie` : t`${counts.cookies} cookies`];
  if (!target.cookieDomain) {
    detail.push(
      counts.localStorage === 1 ? t`${counts.localStorage} local storage item` : t`${counts.localStorage} local storage items`,
      counts.sessionStorage === 1 ? t`${counts.sessionStorage} session storage item` : t`${counts.sessionStorage} session storage items`
    );
  }
  const confirmed = await requestDeleteConfirmation({
    title: target.cookieDomain ? t("Clear all cookies?") : t("Clear all site data?"),
    message: target.cookieDomain
      ? t("This will delete all cookies for the selected domain.")
      : t("This will delete all Cookies, Local Storage, and Session Storage for the current page."),
    detail: [getDisplayHost(target.url), ...detail].join(" · "),
    confirmLabel: t("Clear all")
  });
  if (!confirmed) return;

  setBusy(true);
  suppressCookieWatcher(Math.max(1500, initialItems.length * 30));
  try {
    await assertOperationContext(target);
    const currentRows = await readAllSiteDataRows(toTargetTab(target), target.cookieStoreId);
    const items = operationItemsFromSiteDataRows(currentRows);
    if (items.length === 0) {
      showStatus(t("No site data to clear."), "info");
      return;
    }
    const job = await runOperation({
      target, label: t("Clear all site data"), source: "clear-all-site-data", items
    });
    const result = operationToBatchResult(job);
    await historyController.loadRecentChanges();
    state.selectedId = "";
    state.selectedIds.clear();
    rememberCurrentSelection();
    await refreshData();
    const resultCounts = getBatchOperationCounts(result);
    if (state.autoRefreshPage && resultCounts.success > 0) await reloadOperationTarget(target);
    if (resultCounts.success === items.length && !resultCounts.failed && !resultCounts.skipped) {
      showClearFeedback(elements.clearSiteDataButton);
    }
    showStatus(
      resultCounts.failed === 0
        ? t`Cleared ${resultCounts.success} site data items.`
        : t`Cleared ${resultCounts.success} site data items; ${resultCounts.failed} failed.`,
      resultCounts.failed === 0 ? "success" : "error"
    );
  } catch (error) {
    showStatus(error?.message || t("Failed to clear site data."), "error");
  } finally {
    setBusy(false);
  }
}

function updateExportSelection(ids) {
  const availableIds = new Set(state.rows.map((row) => row.id));
  state.selectedIds = new Set(ids.filter((id) => availableIds.has(id)));
  renderTable();
}

async function importQuickEntries(input) {
  if (!state.tab?.url || !isSupportedPageUrl(state.tab.url)) {
    throw new Error(t`Open an http:// or https:// page before importing ${getCurrentView().plural}.`);
  }

  const pairs = validateQuickInputRows(input, isCookieView() ? "cookie" : "storage");
  const target = createOperationContext(state.tab, state.cookieStoreId);
  const kind = state.dataView;

  setBusy(true);
  clearStatus();
  suppressCookieWatcher(Math.max(1500, pairs.length * 30));

  try {
    await assertOperationContext(target);
    const currentRows = await readSiteDataRows(toTargetTab(target), kind, target.cookieStoreId);
    const previousRows = new Map(pairs.map((pair) => [pair.name, findLikelyImportedRow(pair.name, currentRows, target, kind)]));
    const job = await runOperation({
      target, label: pairs.length === 1 ? t`Import ${pairs.length} item` : t`Import ${pairs.length} items`, source: "quick-import",
      items: pairs.map((pair) => {
        const after = kind === "cookies" ? {
          name: pair.name, value: pair.value, domain: new URL(target.url).hostname,
          path: "/", hostOnly: true, storeId: target.cookieStoreId,
          session: true, secure: false, httpOnly: false, sameSite: "unspecified"
        } : { type: DATA_VIEWS[kind].storageType, origin: target.origin, key: pair.name, value: pair.value };
        return { id: getSiteDataItemId(kind, after), kind, name: pair.name, before: previousRows.get(pair.name)?.raw || null, after };
      })
    });
    const result = operationToBatchResult(job);
    await historyController.loadRecentChanges();
    const lastSaved = result.success.at(-1)?.value;
    const lastImportedRow = lastSaved ? (kind === "cookies" ? toCookieRow(lastSaved) : toStorageRow(lastSaved)) : null;
    if (lastImportedRow) {
      state.selectedId = lastImportedRow.id;
      rememberCurrentSelection();
    }
    await refreshData();

    if (state.autoRefreshPage && result.success.length > 0) {
      await reloadOperationTarget(target);
    }

    showImportStatus(pairs, result);
    return result;
  } catch (error) {
    showStatus(error?.message || t`Failed to import ${getCurrentView().singular}.`, "error");
    throw error;
  } finally {
    setBusy(false);
  }
}

function validateQuickInputRows(rows, kind) {
  const cookies = kind === "cookie";
  const createPair = cookies ? createCookiePair : createStoragePair;
  const nameLabel = cookies ? t("Cookie name") : t("Storage key");
  const pairs = [];
  const names = new Set();
  for (const [index, row] of rows.entries()) {
    const name = String(row?.name || "").trim();
    const value = String(row?.value ?? "");
    if (!name && !value) {
      continue;
    }
    let pair;
    try {
      pair = createPair(name, value);
    } catch (error) {
      error.message = t`Row ${index + 1}: ${error.message}`;
      error.rowIndex = index;
      throw error;
    }
    if (names.has(pair.name)) {
      const error = new TypeError(t`Row ${index + 1}: ${nameLabel} "${pair.name}" is duplicated.`);
      error.rowIndex = index;
      throw error;
    }
    names.add(pair.name);
    pairs.push(pair);
  }
  if (pairs.length === 0) {
    const error = new TypeError(t`Enter at least one ${nameLabel.toLowerCase()}.`);
    error.rowIndex = 0;
    throw error;
  }
  return pairs;
}

function showImportStatus(pairs, result) {
  const counts = getBatchOperationCounts(result);
  if (pairs.length === 1) {
    if (counts.success === 1) {
      showStatus(t`Imported ${pairs[0].name}.`, "success");
    } else {
      showStatus(
        result.failed[0]?.error?.message || t`Failed to import ${getCurrentView().singular}.`,
        "error"
      );
    }
    return;
  }
  if (counts.failed === 0) {
    const view = getCurrentView();
    showStatus(t`Imported ${counts.success} ${counts.success === 1 ? view.singular : view.plural}.`, "success");
    return;
  }
  const view = getCurrentView();
  const itemLabel = counts.success === 1 ? view.singular : view.plural;
  const firstError = result.failed[0]?.error?.message;
  showStatus(
    t`Imported ${counts.success} ${itemLabel}, ${counts.failed} failed.${firstError ? ` ${firstError}` : ""}`,
    "error"
  );
}

function findLikelyImportedRow(name, rows, target, kind) {
  if (kind !== "cookies") {
    return rows.find((row) => row.name === name) || null;
  }

  const host = new URL(target.url).hostname;
  return rows.find((row) =>
    row.name === name &&
    row.path === "/" &&
    !row.partitioned && row.raw.hostOnly && row.raw.storeId === target.cookieStoreId &&
    row.domain === host
  ) || null;
}

function runSelectedValueTool(mode = state.valueToolMode) {
  const row = getSelectedRow();
  if (!row) {
    return;
  }

  const definition = VALUE_TOOL_DEFINITIONS[mode];
  if (!definition) {
    return;
  }

  try {
    const result = {
      title: definition.title,
      text: definition.run(elements.valueInput.value)
    };

    showToolOutput(result.title, result.text, true);
    showStatus(t`${result.title} ready.`, "success");
  } catch (error) {
    clearToolOutput();
    showStatus(error?.message || t("Unable to parse this value."), "error");
  }
}

function showToolOutput(title, text, activate = false) {
  state.toolOutputText = text;
  state.toolOutputTitle = title;
  elements.toolOutputBody.textContent = text;
  elements.toolOutput.setAttribute("aria-label", title);
  elements.valueViewToggleButton.disabled = false;
  elements.valueViewToggleIcon.hidden = false;
  setActiveValueView(activate ? "result" : "raw");
}

function updateAutoToolOutput() {
  const row = getSelectedRow();
  if (!row) {
    clearToolOutput();
    return;
  }

  const result = getAutoValueToolOutput(elements.valueInput.value);
  if (result) {
    showToolOutput(result.title, result.text);
    return;
  }

  clearToolOutput();
}

function clearToolOutput() {
  state.toolOutputText = "";
  state.toolOutputTitle = "";
  elements.toolOutputBody.textContent = "";
  elements.valueViewToggleButton.disabled = true;
  elements.valueViewToggleIcon.hidden = true;
  elements.valueViewToggleButton.removeAttribute("title");
  elements.valueViewToggleButton.setAttribute("aria-label", t("Show result"));
  setActiveValueView("raw");
}

function setActiveValueView(view) {
  const showResult = view === "result" && Boolean(state.toolOutputText);
  state.activeValueView = showResult ? "result" : "raw";
  elements.valueViewSwitch.hidden = !state.toolOutputText;
  elements.valueInput.hidden = showResult;
  elements.toolOutput.hidden = !showResult;
  elements.valueWorkspace.classList.toggle("is-result", showResult);
  updateCopyControl();
  if (showResult) {
    refreshOverlayScrollbars(elements.toolOutputBody);
  } else {
    updateValueWorkspaceHeight();
  }
  elements.valueViewLabel.textContent = showResult ? state.toolOutputTitle : t("Raw");
  if (state.toolOutputText) {
    const nextViewLabel = showResult ? t("raw value") : state.toolOutputTitle;
    elements.valueViewToggleButton.title = t`Show ${nextViewLabel}`;
    elements.valueViewToggleButton.setAttribute("aria-label", t`Show ${nextViewLabel}`);
  }
}

function updateValueWorkspaceHeight() {
  if (elements.valueInput.hidden) {
    return;
  }

  const editorScrollTop = elements.cookieEditor.scrollTop;
  elements.valueWorkspace.style.height = `${VALUE_WORKSPACE_DEFAULT_HEIGHT}px`;
  const requiredHeight = elements.valueInput.scrollHeight + VALUE_WORKSPACE_FOOTER_HEIGHT;
  const nextHeight = Math.min(
    VALUE_WORKSPACE_MAX_HEIGHT,
    Math.max(VALUE_WORKSPACE_DEFAULT_HEIGHT, requiredHeight)
  );
  elements.valueWorkspace.style.height = `${nextHeight}px`;
  elements.cookieEditor.scrollTop = editorScrollTop;
  refreshOverlayScrollbars(elements.valueInput);
}

async function copyToolOutput() {
  if (!state.toolOutputText) {
    return;
  }

  try {
    await writeClipboard(state.toolOutputText);
    clearStatus();
    showCopyFeedback(elements.copyButton);
  } catch (error) {
    resetCopyFeedback(elements.copyButton);
    showStatus(error?.message || t("Failed to copy."), "error");
  }
}

function applyColumnWidths() {
  state.columnWidths.forEach((width, index) => {
    document.documentElement.style.setProperty(COLUMN_CSS_VARS[index], `${width}px`);
  });
}

function getCurrentView() {
  return DATA_VIEWS[state.dataView] || DATA_VIEWS.cookies;
}

function isCookieView() {
  return state.dataView === "cookies";
}

function measureGlobalActionLabels() {
  const segmenter = new Intl.Segmenter();
  const range = document.createRange();
  for (const button of [elements.importButton, elements.exportButton]) {
    const label = button.querySelector(".data-action-label");
    const text = label.firstElementChild.firstChild;
    const { left, width } = label.firstElementChild.getBoundingClientRect();
    const characters = Array.from(segmenter.segment(text.data));
    range.setStart(text, 0);
    const revealPoints = characters.map(({ index, segment }) => {
      range.setEnd(text, index + segment.length);
      return Math.min(1, (range.getBoundingClientRect().right - left) / width);
    });
    const hidePoints = [0, ...revealPoints.slice(0, -1)].reverse().map(point => 1 - point);

    // The same width transition exposes the text and moves the neighboring buttons.
    label.style.setProperty("--label-width", `${width}px`);
    for (const [direction, points] of [["show", revealPoints], ["hide", hidePoints]]) {
      const stops = points.map((point, index) => {
        const start = 100 * (index + 0.7) / points.length;
        const end = 100 * (index + 1) / points.length;
        return `${point.toFixed(6)} ${start}% ${end}%`;
      });
      label.style.setProperty(`--label-${direction}-easing`, `linear(0, ${stops.join(", ")})`);
    }
  }
}

function renderViewChrome() {
  const view = getCurrentView();
  const cookieView = isCookieView();
  document.body.dataset.view = state.dataView;
  elements.loadingState.textContent = view.loadingMessage;
  elements.searchInput.placeholder = isCookieView()
    ? state.selectedOnly ? t("Search selected cookies") : t("Search name, value, domain, path")
    : state.selectedOnly ? t("Search selected items") : t("Search key, value, origin");
  updateRefreshControlState();
  const clearCookiesLabel = state.tab?.cookieDomain ? t("Clear all cookies for this domain") : "";
  elements.clearSiteDataButton.setAttribute("aria-label", clearCookiesLabel || t("Clear all current page cookies and storage"));
  elements.clearSiteDataButton.dataset.tooltip = clearCookiesLabel || t("Clear all cookies, Local Storage, and Session Storage for this page");
  elements.importButton.setAttribute("aria-label", t("Import"));
  elements.importButton.dataset.tooltip = t("Import");
  elements.detailsView.setAttribute("aria-label", t`${view.title} editor`);
  elements.detailPlaceholder.textContent = t`Select a ${view.singular}`;
  elements.expirationEditorCell.hidden = !cookieView;
  elements.metaExpires.hidden = cookieView;

  elements.dataViewButtons.forEach((button) => {
    const isActive = button.dataset.view === state.dataView;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });

  document.querySelectorAll("th[data-column-index]").forEach((header) => {
    const index = Number(header.dataset.columnIndex);
    const handle = header.querySelector(".column-resizer");
    if (index === 0) {
      elements.nameSortLabel.textContent = view.tableLabels[index];
    } else {
      header.childNodes.forEach((node) => {
        if (node !== handle) {
          node.remove();
        }
      });
      header.insertBefore(document.createTextNode(view.tableLabels[index]), handle || null);
    }
    if (handle) {
      handle.title = t`Resize ${view.tableLabels[index]} column`;
      handle.setAttribute("aria-label", t`Resize ${view.tableLabels[index]} column`);
    }
  });
  updateNameSortControl();

  [
    elements.metaDomainLabel,
    elements.metaPathLabel,
    elements.metaExpiresLabel,
    elements.metaSameSiteLabel,
    elements.metaStoreLabel
  ].forEach((label, index) => {
    label.textContent = view.metaLabels[index];
  });
}

function initializeColumnResizers() {
  document.querySelectorAll("th[data-column-index]").forEach((header) => {
    const index = Number(header.dataset.columnIndex);
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "column-resizer";
    handle.title = t`Resize ${header.textContent.trim()} column`;
    handle.setAttribute("aria-label", t`Resize ${header.textContent.trim()} column`);
    handle.addEventListener("pointerdown", (event) => startColumnResize(event, index));
    handle.addEventListener("keydown", (event) => resizeColumnWithKeyboard(event, index));
    header.append(handle);
  });
}

function currentColumnWidth(handle, index) {
  // The pinned name column can be narrower than its preference in a small panel.
  return index === 0 ? handle.closest("th").offsetWidth : state.columnWidths[index];
}

function startColumnResize(event, index) {
  event.preventDefault();
  const startX = event.clientX;
  const startWidth = currentColumnWidth(event.currentTarget, index);

  const onPointerMove = (moveEvent) => {
    const nextWidth = clampColumnWidth(startWidth + moveEvent.clientX - startX, index);
    state.columnWidths[index] = nextWidth;
    applyColumnWidths();
  };

  const onPointerUp = async () => {
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    await savePreferences({
      columnWidths: state.columnWidths,
      columnWidthsVersion: COLUMN_WIDTHS_VERSION
    });
  };

  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", onPointerUp, { once: true });
}

async function resizeColumnWithKeyboard(event, index) {
  const width = currentColumnWidth(event.currentTarget, index);
  const directions = {
    ArrowLeft: -12,
    ArrowRight: 12,
    Home: MIN_COLUMN_WIDTHS[index] - width,
    End: DEFAULT_COLUMN_WIDTHS[index] - width
  };

  if (!(event.key in directions)) {
    return;
  }

  event.preventDefault();
  state.columnWidths[index] = clampColumnWidth(width + directions[event.key], index);
  applyColumnWidths();
  await savePreferences({
    columnWidths: state.columnWidths,
    columnWidthsVersion: COLUMN_WIDTHS_VERSION
  });
}

function renderHeader(tab) {
  elements.hostLabel.textContent = getDisplayHost(tab?.url);
  renderSiteIcon(tab);
}

function renderSiteIcon(tab) {
  const safeFaviconUrl = getTabFaviconUrl(tab);
  if (elements.siteIcon.dataset.source === safeFaviconUrl) {
    return;
  }

  elements.siteIcon.dataset.source = safeFaviconUrl;
  elements.siteIcon.hidden = true;
  if (!safeFaviconUrl) {
    elements.siteIcon.removeAttribute("src");
    return;
  }

  elements.siteIcon.src = safeFaviconUrl;
}

function renderTable({ filter = false, incremental = false } = {}) {
  if (state.selectedOnly && state.selectedIds.size === 0) {
    resetSelectedOnly();
  }
  const visibleRows = getVisibleRows();
  if (!incremental) elements.tableWrap.parentElement.querySelector(".filter-exit")?.remove();
  const previous = filter ? captureFilterRows(elements.cookieTableBody) : null;
  const favoriteIds = new Set(visibleRows
    .filter((row) => isFavorite(row.id))
    .map((row) => row.id));
  renderDataTable({
    incremental,
    tableBody: elements.cookieTableBody,
    rows: visibleRows,
    selectedId: state.selectedId,
    selectedIds: state.selectedIds,
    favoriteIds,
    onSelect: selectItem,
    onToggle: toggleRowSelection
  });
  const searching = Boolean(state.selectedOnly ? state.selectedSearchQuery : state.searchQuery);
  const count = String(visibleRows.length);
  const countChanged = elements.searchCount.hidden || elements.searchCount.textContent !== count;
  elements.searchCount.hidden = !searching;
  elements.searchCount.textContent = count;
  elements.emptyState.textContent = searching && state.rows.length ? t("No items in the current view") : state.emptyMessage;
  const needsSiteAccess = Boolean(state.tab?.url && isSupportedPageUrl(state.tab.url))
    && !siteController.canAccessSite;
  elements.emptyState.hidden = state.loading || needsSiteAccess || visibleRows.length > 0;
  elements.siteAccessState.hidden = state.loading || !needsSiteAccess;
  if (!incremental) {
    renderHeader(state.tab);
    updateActionAvailability();
  }
  updateSelectionSummary(visibleRows);
  if (filter) {
    animateFilterRows(elements.cookieTableBody, previous, visibleRows, elements.emptyState);
    if (searching && countChanged) {
      playMotion(elements.searchCount, "filter-count", { opacity: [.35, 1] }, { duration: 130 });
    }
  }
}

function getVisibleRows() {
  let rows = state.rows;
  if (state.selectedOnly) {
    rows = rows.filter((row) => state.selectedIds.has(row.id));
  }

  const query = state.selectedOnly ? state.selectedSearchQuery : state.searchQuery;
  if (query) {
    const getSearchText = isCookieView() ? getCookieSearchText : getStorageSearchText;
    rows = rows.filter((row) => getSearchText(row).includes(query));
  }

  const sortDirection = state.nameSortDirections[state.dataView];
  if (sortDirection !== "none") {
    rows = sortRowsByName(rows, sortDirection);
  }

  return sortFavoriteRowsFirst(rows, state.favoriteItemIds, state.dataView);
}

function toggleNameSort() {
  const currentDirection = state.nameSortDirections[state.dataView];
  state.nameSortDirections[state.dataView] = currentDirection === "ascending"
    ? "descending"
    : "ascending";
  updateNameSortControl();
  renderTable();
}

function updateNameSortControl() {
  const label = getCurrentView().tableLabels[0];
  const direction = state.nameSortDirections[state.dataView];
  const nextDirection = direction === "ascending" ? "descending" : "ascending";
  const actionLabel = nextDirection === "ascending" ? t`Sort ${label} ascending` : t`Sort ${label} descending`;
  elements.nameSortHeader.setAttribute("aria-sort", direction);
  elements.nameSortLabel.textContent = label;
  elements.nameSortButton.title = actionLabel;
  elements.nameSortButton.setAttribute("aria-label", actionLabel);
}

function isFavorite(itemId) {
  return state.favoriteItemIds.has(makeFavoriteItemId(state.dataView, itemId));
}

async function toggleFavorite(itemId, favorite) {
  const favoriteItemId = makeFavoriteItemId(state.dataView, itemId);
  if (pendingFavoriteIds.has(favoriteItemId)) return;
  pendingFavoriteIds.add(favoriteItemId);
  const previousFavorites = new Set(state.favoriteItemIds);

  if (favorite) {
    state.favoriteItemIds.add(favoriteItemId);
  } else {
    state.favoriteItemIds.delete(favoriteItemId);
  }
  renderTable();
  updateEditorFavoriteButton();

  try {
    state.favoriteItemIds = new Set(await setFavoriteSiteDataId(favoriteItemId, favorite));
    renderTable();
    updateEditorFavoriteButton();
  } catch {
    state.favoriteItemIds = previousFavorites;
    renderTable();
    updateEditorFavoriteButton();
    showStatus(t("Failed to update favorites."), "error");
  } finally {
    pendingFavoriteIds.delete(favoriteItemId);
    updateEditorFavoriteButton();
  }
}

async function loadFavoriteSiteDataIds() {
  try {
    state.favoriteItemIds = new Set(await getFavoriteSiteDataIds());
  } catch {
    state.favoriteItemIds = new Set();
  }
}

function startFavoriteWatcher() {
  if (!chrome.storage?.onChanged) {
    return;
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[FAVORITE_SITE_DATA_IDS_KEY]) {
      return;
    }

    const nextFavoriteItemIds = new Set(normalizeFavoriteItemIds(
      changes[FAVORITE_SITE_DATA_IDS_KEY].newValue
    ));
    if (areSetsEqual(state.favoriteItemIds, nextFavoriteItemIds)) {
      return;
    }

    state.favoriteItemIds = nextFavoriteItemIds;
    renderTable();
    updateEditorFavoriteButton();
  });
}

function areSetsEqual(a, b) {
  return a.size === b.size && [...a].every((value) => b.has(value));
}

function selectItem(id, rowElement) {
  if (state.busy || state.loading) {
    return;
  }
  rememberEditorDraft();
  const changed = state.selectedId !== id;
  state.selectedId = id;
  rememberCurrentSelection();

  if (!rowElement?.isConnected || rowElement.dataset.itemId !== id) {
    renderTable();
  } else if (changed) {
    elements.cookieTableBody.querySelector("tr.is-selected")?.classList.remove("is-selected");
    rowElement.classList.add("is-selected");
  }

  renderSelectedItem();

  if (changed) {
    setActiveDetailView("details");
    elements.cookieEditor.scrollTop = 0;
  }
}

function toggleRowSelection(id, selected, rowElement) {
  if (state.busy || state.loading) {
    renderTable();
    return;
  }
  if (selected) {
    state.selectedIds.add(id);
  } else {
    state.selectedIds.delete(id);
  }

  if (state.selectedOnly || !rowElement?.isConnected || rowElement.dataset.itemId !== id) {
    renderTable({ filter: state.selectedOnly });
    return;
  }

  rowElement.classList.toggle("is-checked", selected);
  updateSelectionSummary();
}

function toggleSelectedOnly() {
  if (state.selectedIds.size === 0) {
    return;
  }

  state.selectedOnly = !state.selectedOnly;
  state.selectedSearchQuery = "";
  elements.searchInput.value = state.selectedOnly ? "" : state.searchQuery;
  renderViewChrome();
  renderTable({ filter: true });
}

function resetSelectedOnly() {
  if (!state.selectedOnly && !state.selectedSearchQuery) {
    return;
  }
  state.selectedOnly = false;
  state.selectedSearchQuery = "";
  elements.searchInput.value = state.searchQuery;
  renderViewChrome();
}

function toggleSelectAllVisible() {
  if (state.busy || state.loading) {
    return;
  }
  const visibleRows = getVisibleRows();
  if (elements.selectAllCheckbox.checked) {
    visibleRows.forEach((row) => state.selectedIds.add(row.id));
  } else {
    visibleRows.forEach((row) => state.selectedIds.delete(row.id));
  }
  renderTable();
}

function pruneSelectedIds() {
  const ids = new Set(state.rows.map((row) => row.id));
  for (const id of state.selectedIds) {
    if (!ids.has(id)) {
      state.selectedIds.delete(id);
    }
  }
}

function getSelectedRows() {
  return state.rows.filter((row) => state.selectedIds.has(row.id));
}

function updateSelectionSummary(visibleRows = null) {
  const selectedCount = state.selectedIds.size;
  const visibleRowCount = visibleRows
    ? visibleRows.length
    : elements.cookieTableBody.rows.length;
  const visibleSelectedCount = visibleRows
    ? visibleRows.filter((row) => state.selectedIds.has(row.id)).length
    : elements.cookieTableBody.querySelectorAll(".select-cell input:checked").length;
  const hiddenSelectedCount = Math.max(0, selectedCount - visibleSelectedCount);
  const selectedLabel = t`${selectedCount} selected${hiddenSelectedCount ? t` · ${hiddenSelectedCount} hidden` : ""}`;
  const totalLabel = t`total ${state.rows.length}`;
  elements.selectionCountLabel.textContent = `${selectedLabel} | ${totalLabel}`;
  elements.selectionCount.disabled = selectedCount === 0;
  elements.selectionCount.setAttribute("aria-pressed", String(state.selectedOnly));
  elements.selectionCount.title = state.selectedOnly ? t("Show all items") : t("Show selected items");
  elements.batchActions.hidden = selectedCount === 0;
  elements.batchEditButton.disabled = state.busy || state.loading || selectedCount === 0;
  elements.batchDeleteButton.disabled = state.busy || state.loading || selectedCount === 0;
  elements.selectAllCheckbox.disabled = state.busy || state.loading;
  elements.selectAllCheckbox.checked = visibleRowCount > 0 && visibleSelectedCount === visibleRowCount;
  elements.selectAllCheckbox.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleRowCount;
}

function setActiveDetailView(view) {
  state.activeDetailView = view === "history" ? "history" : "details";

  const isHistoryView = state.activeDetailView === "history";
  elements.detailsView.hidden = isHistoryView;
  elements.historyPanel.hidden = !isHistoryView;
  elements.historyViewButton.classList.toggle("is-active", isHistoryView);
  elements.historyViewButton.setAttribute("aria-pressed", String(isHistoryView));
  updateHistoryButtonState();

  if (isHistoryView) {
    renderHistory();
  }
}

function rememberEditorDraft() {
  if (!renderedEditor) {
    return;
  }
  const { key, row, kind } = renderedEditor;
  const cookie = kind === "cookies";
  const originalExpiration = cookie && !row.session && Number.isFinite(row.raw.expirationDate)
    ? formatDateTimeLocal(row.raw.expirationDate)
    : "";
  editorDrafts.capture(key, row, elements.valueInput.value,
    cookie ? elements.expirationInput.value : "", originalExpiration);
}

function discardEditorDraft(row, target, { keepEditor = false } = {}) {
  const kind = row.type === "session" ? "sessionStorage" : row.type === "local" ? "localStorage" : "cookies";
  const key = getEditorDraftKey(target, kind, row.id);
  editorDrafts.remove(key);
  if (!keepEditor && renderedEditor?.key === key) {
    renderedEditor = null;
  }
}

async function prepareRowForSave(row, target) {
  const kind = row.type === "session" ? "sessionStorage" : row.type === "local" ? "localStorage" : "cookies";
  const readCurrentRow = async () => {
    const rows = await readSiteDataRows(toTargetTab(target), kind, target.cookieStoreId);
    const current = rows.find((item) => item.id === row.id);
    if (!current) {
      throw new Error(t("This item was removed from the page. Your draft was kept."));
    }
    return current;
  };
  const current = await readCurrentRow();
  const key = getEditorDraftKey(target, kind, row.id);
  if (editorDrafts.hasConflict(key, current) || getEditorRowSignature(row) !== getEditorRowSignature(current)) {
    const confirmed = await requestDeleteConfirmation({
      title: t("Overwrite changed item?"),
      message: t`"${row.name}" changed on the page after editing started.`,
      detail: kind === "cookies"
        ? t("The current value and expiration will be replaced by your draft.")
        : t("The current page value will be replaced by your draft."),
      confirmLabel: t("Overwrite")
    });
    if (!confirmed) {
      return null;
    }
    await assertOperationContext(target);
    const latest = await readCurrentRow();
    if (getEditorRowSignature(latest) !== getEditorRowSignature(current)) {
      throw new Error(t("This item changed again. Refresh and review it before saving. Your draft was kept."));
    }
  }
  return current;
}

function renderSelectedItem() {
  rememberEditorDraft();
  const row = getSelectedRow();
  const hasSelection = Boolean(row);

  clearToolOutput();
  elements.detailPlaceholder.hidden = hasSelection;
  elements.cookieEditor.hidden = !hasSelection;
  updateEditorFavoriteButton();

  if (!row) {
    renderedEditor = null;
    renderHistory();
    updateSelectionControls();
    return;
  }

  elements.editorName.textContent = row.name;
  elements.editorName.title = row.name;
  elements.editorLocation.textContent = getRowLocation(row);
  elements.editorLocation.title = getRowLocation(row);
  const target = createOperationContext(state.tab, state.cookieStoreId);
  const key = getEditorDraftKey(target, state.dataView, row.id);
  const draft = editorDrafts.get(key);
  renderedEditor = { key, row, target, kind: state.dataView };
  elements.valueInput.value = draft?.value ?? row.value;
  populateExpirationEditor(row);
  if (draft && isCookieView()) {
    elements.expirationInput.value = draft.expiration;
    updateExpirationValidity();
  }
  if (editorDrafts.hasConflict(key, row)) {
    showStatus(t("This item changed on the page. Your draft was kept."), "warning");
  }
  updateAutoToolOutput();
  updateValueWorkspaceHeight();
  elements.metaDomain.textContent = row.domain;
  elements.metaDomain.title = row.domain;
  elements.metaPath.textContent = row.path;
  elements.metaPath.title = row.path;
  elements.metaExpires.textContent = row.expires;
  elements.metaExpires.title = row.expires;
  elements.metaSameSite.textContent = row.sameSite || "-";
  elements.metaStore.textContent = row.storeId || t("Default");
  elements.metaSize.textContent = `${row.size} B`;

  renderEditorChips(row);
  renderHistory();
  updateSelectionControls();
}

function updateEditorFavoriteButton() {
  const row = getSelectedRow();
  const favorite = Boolean(row && isFavorite(row.id));
  const itemName = row?.name || "item";
  const label = favorite ? t`Remove ${itemName} from favorites` : t`Favorite ${itemName}`;
  const tooltip = isCookieView() ? t`My favorite cookie ${itemName}` : label;

  elements.editorFavoriteButton.classList.toggle("is-favorite", favorite);
  elements.editorFavoriteButton.setAttribute("aria-pressed", String(favorite));
  elements.editorFavoriteButton.setAttribute("aria-label", label);
  elements.editorFavoriteButton.title = tooltip;
  const pending = row && pendingFavoriteIds.has(makeFavoriteItemId(state.dataView, row.id));
  elements.editorFavoriteButton.disabled = state.busy || state.loading || !row || pending;
  elements.editorFavoriteButton.setAttribute("aria-busy", String(Boolean(pending)));
}

function renderEditorChips(row) {
  const chips = [];

  if (isCookieView()) {
    if (row.httpOnly) {
      chips.push({ label: "HttpOnly", className: "is-danger" });
    }
    if (row.secure) {
      chips.push({ label: "Secure", className: "is-accent" });
    }
    if (row.session) {
      chips.push({ label: t("Session"), className: "" });
    }
    if (row.partitioned) {
      chips.push({ label: "Partitioned", className: "" });
    }
    if (row.partitionTopLevelSite) {
      chips.push({ label: `CHIPS ${row.partitionTopLevelSite}`, className: "" });
    }
  } else {
    chips.push({
      label: getStorageTypeLabel(row.type),
      className: row.type === "session" ? "" : "is-accent"
    });
  }

  elements.editorChips.replaceChildren(
    ...chips.map((chip) => {
      const span = document.createElement("span");
      span.className = `chip ${chip.className}`.trim();
      span.textContent = chip.label;
      return span;
    })
  );
}

function getRowLocation(row) {
  if (isCookieView()) {
    return `${row.domain}${row.path}`;
  }

  return `${row.origin || row.domain} ${getStorageTypeLabel(row.type)}`.trim();
}

function getRowJson(row) {
  return isCookieView() ? getCookieJson(row) : getStorageJson(row);
}

function populateExpirationEditor(row) {
  if (!isCookieView()) {
    return;
  }

  elements.expirationInput.value = row.session || !Number.isFinite(row.raw?.expirationDate)
    ? ""
    : formatDateTimeLocal(row.raw.expirationDate);
  elements.expirationInput.min = formatDateTimeLocal(Date.now() / 1000 + 1);
  updateExpirationValidity();
}

function updateExpirationValidity() {
  elements.expirationInput.setCustomValidity("");
  if (!elements.expirationInput.value) {
    return;
  }

  const expirationDate = new Date(elements.expirationInput.value).getTime();
  if (!Number.isFinite(expirationDate)) {
    elements.expirationInput.setCustomValidity(t("Enter a valid expiration date and time."));
  } else if (expirationDate <= Date.now()) {
    elements.expirationInput.setCustomValidity(t("Expiration must be in the future."));
  }
}

function getExpirationDraft() {
  if (!elements.expirationInput.value) {
    return { session: true };
  }

  updateExpirationValidity();
  const expirationDate = new Date(elements.expirationInput.value).getTime() / 1000;
  if (!elements.expirationInput.validity.valid || !Number.isFinite(expirationDate)) {
    return null;
  }

  return {
    session: false,
    expirationDate
  };
}

function formatDateTimeLocal(expirationDate) {
  const date = new Date(expirationDate * 1000);
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    "-",
    pad(date.getMonth() + 1),
    "-",
    pad(date.getDate()),
    "T",
    pad(date.getHours()),
    ":",
    pad(date.getMinutes()),
    ":",
    pad(date.getSeconds())
  ].join("");
}

function hasSelectedItemChanges(row) {
  return Boolean(row) && (
    elements.valueInput.value !== row.value ||
    (isCookieView() && isExpirationDraftChanged(row))
  );
}

function isExpirationDraftChanged(row) {
  const draft = getExpirationDraft();
  if (!draft) {
    return true;
  }
  if (draft.session !== Boolean(row.session)) {
    return true;
  }
  if (draft.session) {
    return false;
  }

  return !Number.isFinite(row.raw?.expirationDate) ||
    Math.abs(draft.expirationDate - row.raw.expirationDate) >= 1;
}

function updateSaveState() {
  const row = getSelectedRow();
  const hasChanges = hasSelectedItemChanges(row);
  elements.saveButton.disabled = state.busy || state.loading || !hasChanges;
  elements.resetButton.disabled = state.busy || state.loading || !hasChanges;
  updateToolState();
}

function updateToolState() {
  const hasSelection = Boolean(getSelectedRow());
  const hasOutput = Boolean(state.toolOutputText);
  elements.valueToolsButton.disabled = state.busy || state.loading || !hasSelection;
  elements.valueViewToggleButton.disabled = state.busy || state.loading || !hasSelection || !hasOutput;
  if (!hasSelection) {
    setValueToolsMenuOpen(false);
  }
}

function updateSelectionControls() {
  const hasSelection = Boolean(getSelectedRow());
  const blocked = state.busy || state.loading;
  elements.deleteButton.disabled = blocked || !hasSelection;
  elements.copyButton.disabled = blocked || !hasSelection;
  elements.copyMenuButton.disabled = blocked || !hasSelection;
  if (!hasSelection) {
    setCopyMenuOpen(false);
  }
  elements.clearHistoryButton.disabled = blocked || getVisibleRecentChanges().length === 0;
  updateSaveState();
}

function getHistoryItemKind() {
  return {
    cookies: "cookie",
    localStorage: "localStorage",
    sessionStorage: "sessionStorage"
  }[state.dataView] || "cookie";
}

function getSelectedRow() {
  return state.rows.find((row) => row.id === state.selectedId) || null;
}

function setLoading(isLoading) {
  state.loading = isLoading;
  elements.loadingState.hidden = !isLoading;
  elements.refreshButton.disabled = state.busy || isLoading;
  siteController.renderSiteOptions();
  elements.requestPermissionButton.disabled = state.busy || isLoading;
  siteController.updateSiteAccessRequestButtons();
  elements.dataViewButtons.forEach((button) => { button.disabled = state.busy || isLoading; });
  elements.valueInput.disabled = state.busy || isLoading;
  elements.expirationInput.disabled = state.busy || isLoading;
  updateActionAvailability();
  updateEditorFavoriteButton();
  updateSelectionControls();
  renderHistory();
  renderTable();
}

function updateActionAvailability() {
  const supportedPage = Boolean(state.tab?.url && isSupportedPageUrl(state.tab.url));
  const canAccessSite = supportedPage && !state.tab.unavailable && siteController.canAccessSite;
  const unavailable = Boolean(siteController.getStorageUnavailableMessage(state.tab));
  elements.exportButton.disabled = state.busy || state.loading || !canAccessSite || unavailable;
  elements.importButton.disabled = state.busy || state.loading || !canAccessSite || unavailable;
  elements.profilesButton.disabled = state.busy || state.loading || !canAccessSite || unavailable;
  elements.clearSiteDataButton.disabled = state.busy || state.loading || !canAccessSite;
}

function setBusy(isBusy) {
  state.busy = isBusy;
  if (!isBusy) siteController.flushAccessRefresh();
  elements.refreshButton.disabled = isBusy || state.loading;
  siteController.renderSiteOptions();
  elements.requestPermissionButton.disabled = isBusy || state.loading;
  siteController.updateSiteAccessRequestButtons();
  elements.valueInput.disabled = isBusy || state.loading;
  elements.expirationInput.disabled = isBusy || state.loading;
  renderHistory();
  if (isBusy) {
    elements.dataViewButtons.forEach((button) => {
      button.disabled = true;
    });
    elements.saveButton.disabled = true;
    elements.deleteButton.disabled = true;
    elements.resetButton.disabled = true;
    elements.copyButton.disabled = true;
    elements.copyMenuButton.disabled = true;
    setCopyMenuOpen(false);
    elements.valueToolsButton.disabled = true;
    setValueToolsMenuOpen(false);
    elements.valueViewToggleButton.disabled = true;
    elements.clearHistoryButton.disabled = true;
    elements.exportButton.disabled = true;
    elements.importButton.disabled = true;
    elements.profilesButton.disabled = true;
    elements.clearSiteDataButton.disabled = true;
    elements.batchEditButton.disabled = true;
    elements.batchDeleteButton.disabled = true;
    elements.editorFavoriteButton.disabled = true;
    return;
  }

  elements.dataViewButtons.forEach((button) => {
    button.disabled = state.loading;
  });
  const hasSelection = Boolean(getSelectedRow());
  elements.deleteButton.disabled = !hasSelection;
  updateEditorFavoriteButton();
  updateActionAvailability();
  updateSelectionControls();
  updateSelectionSummary();
}
