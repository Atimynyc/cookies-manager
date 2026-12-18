import { t } from "../shared/i18n.js";
import { cancelDialogFromBackdrop } from "./popup-dialogs.js";
import { createSiteDataExportView } from "./popup-export-view.js";
import { createSiteDataImportView } from "./popup-import-view.js";
import { createSavedStatesView } from "./popup-saved-states-view.js";
import { playMotion } from "./popup-motion.js";

export function createSiteDataWorkbench({
  dialog,
  getContext,
  onPreview,
  onApply,
  onUndo,
  onQuickImport,
  onBuildPackage,
  onExportSelectionChange,
  onCopy,
  onSaveJson,
  onSaveText,
  onLoadProfiles,
  onCreateProfile,
  onRenameProfile,
  onDuplicateProfile,
  onDeleteProfile,
  onExportProfile,
  onResolveProfile
}) {
  const title = dialog.querySelector("#workbenchTitle");
  const target = dialog.querySelector("#workbenchTarget");
  const closeButton = dialog.querySelector("#workbenchCloseButton");
  const views = dialog.querySelectorAll("[data-workbench-view]");
  let activeView = "import";
  let busy = false;

  const importView = createSiteDataImportView({
    dialog,
    getContext,
    setBusy,
    isBusy: () => busy,
    onPreview,
    onApply,
    onUndo,
    onQuickImport,
    onResolveProfile,
    onShowImport: () => setView("import"),
    onBackToProfiles: async (focusProfileId) => {
      setView("profiles");
      await savedStatesView.open({ focusProfileId });
    }
  });

  const exportView = createSiteDataExportView({
    dialog,
    getContext,
    setWorkbenchBusy: setBusy,
    onBuildPackage,
    onExportSelectionChange,
    onCopy,
    onSaveJson,
    onSaveText
  });

  const savedStatesView = createSavedStatesView({
    dialog,
    getContext,
    setBusy,
    onLoadProfiles,
    onCreateProfile,
    onRenameProfile,
    onDuplicateProfile,
    onDeleteProfile,
    onExportProfile,
    onPrepareProfile: importView.prepareProfile
  });

  closeButton.addEventListener("click", () => dialog.close("cancel"));
  dialog.addEventListener("click", cancelDialogFromBackdrop);

  async function open(initialView = "import") {
    const { targetLabel } = getContext();
    target.textContent = targetLabel;
    target.title = targetLabel;
    if (initialView === "import") importView.open();
    setView(initialView);
    dialog.showModal();
    if (activeView === "import") importView.focus();
    if (activeView === "export") exportView.open();
    if (activeView === "profiles") {
      playMotion(dialog, "profiles-open", { opacity: [0, .18, 1], offset: [0, .4, 1] }, { duration: 115 });
      await savedStatesView.open();
    }
  }

  function setView(view) {
    activeView = view;
    title.textContent = {
      import: importView.getTitle(),
      export: t("Export"),
      profiles: t("Snapshots")
    }[view];
    for (const section of views) {
      section.hidden = section.dataset.workbenchView !== view;
    }
  }

  function setBusy(value) {
    busy = value;
    for (const button of dialog.querySelectorAll("button")) {
      if (button !== closeButton) button.disabled = busy;
    }
    if (!busy) importView.updateApplyState();
  }

  function localize() {
    setView(activeView);
    importView.localize();
    exportView.localize();
    savedStatesView.localize();
  }

  return { open, localize };
}
