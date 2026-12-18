import { t } from "../shared/i18n.js";
import { getDisplayHost } from "../shared/url.js";
import { writeClipboard } from "./popup-feedback.js";

function loadWorkbenchModules() {
  return Promise.all([
    import("./popup-workbench.js"),
    import("./popup-site-data-controller.js"),
    import("./popup-downloads.js")
  ]);
}

export function createPopupWorkbenchController({
  dialog,
  site,
  getCurrentView,
  getRowLocation,
  getSelectedRows,
  refreshData,
  suppressCookieWatcher,
  showStatus,
  requestDeleteConfirmation,
  requestTextInput,
  importQuickEntries,
  updateExportSelection,
  loadModules = loadWorkbenchModules
}) {
  let workbenchPromise = null;
  let opening = false;

  function getContext() {
    const { tab, dataView, rows, selectedIds, cookieStoreId } = site;
    const targetUrl = tab?.url || "";
    const currentViewLabel = getCurrentView().title;
    return {
      targetUrl,
      targetLabel: targetUrl ? `${getDisplayHost(targetUrl)} \u00b7 ${currentViewLabel}` : t("No supported target"),
      currentViewLabel,
      currentKind: dataView,
      currentCount: rows.length,
      selectedCount: selectedIds.size,
      selectedIds: [...selectedIds],
      currentRows: rows.map((row) => ({
        id: row.id, name: row.name, location: getRowLocation(row), kind: dataView
      })),
      cookieStoreId
    };
  }

  async function createWorkbench() {
    const [
      { createSiteDataWorkbench },
      { createPopupSiteDataController },
      { saveJsonFile, saveTextFile }
    ] = await loadModules();
    const data = createPopupSiteDataController({
      state: site,
      getSelectedRows,
      refreshData,
      suppressCookieWatcher,
      showStatus,
      requestDeleteConfirmation,
      requestTextInput
    });
    return createSiteDataWorkbench({
      dialog,
      getContext,
      onPreview: data.previewPackage,
      onApply: data.applyPackage,
      onUndo: data.undoLatestBatch,
      onQuickImport: importQuickEntries,
      onBuildPackage: data.buildExportForScope,
      onExportSelectionChange: updateExportSelection,
      onCopy: writeClipboard,
      onSaveJson: saveJsonFile,
      onSaveText: saveTextFile,
      onLoadProfiles: data.getProfiles,
      onCreateProfile: data.createProfileFromCurrentSite,
      onRenameProfile: data.renameSavedProfile,
      onDuplicateProfile: data.duplicateSavedProfile,
      onDeleteProfile: data.deleteSavedProfile,
      onExportProfile: data.exportSavedProfile,
      onResolveProfile: data.resolveProfileVariables
    });
  }

  async function open(view) {
    if (opening) return;
    opening = true;
    try {
      workbenchPromise ??= createWorkbench().catch((error) => {
        workbenchPromise = null;
        throw error;
      });
      const workbench = await workbenchPromise;
      await workbench.open(view);
    } catch (error) {
      showStatus(error?.message || t("Failed to open site data tools."), "error");
    } finally {
      opening = false;
    }
  }

  async function localize() {
    if (!workbenchPromise) return;
    // The opening action already reports any load failure.
    const workbench = await workbenchPromise.catch(() => null);
    workbench?.localize();
  }

  return { open, localize };
}
