import { t } from "../shared/i18n.js";
import { createImportSource } from "./popup-import-source.js";
import { showImportFeedback, showTransferError } from "./popup-transfer-feedback.js";

const STATUS_LABELS = {
  get new() { return t("New"); },
  get modified() { return t("Modified"); },
  get same() { return t("Same"); },
  get conflict() { return t("Conflict"); },
  get unsupported() { return t("Unsupported"); }
};

const KIND_LABELS = {
  get cookies() { return t("Cookie"); },
  get localStorage() { return t("Local"); },
  get sessionStorage() { return t("Session"); }
};

export function createSiteDataImportView({
  dialog, getContext, setBusy, isBusy, onPreview, onApply, onUndo,
  onQuickImport, onResolveProfile, onShowImport, onBackToProfiles
}) {
  const elements = getElements(dialog);
  const state = {
    dataPackage: null,
    preview: null,
    previewProfileId: "",
    selectedIds: new Set()
  };
  const source = createImportSource({
    dialog, getContext, setBusy, isBusy, onQuickImport,
    onPackage: async (dataPackage) => {
      state.dataPackage = dataPackage;
      elements.packageMappingToggle.checked = false;
      await refreshPreview();
    }
  });

  elements.backToSavedStatesButton.addEventListener("click", returnToSavedStates);
  elements.changePackageSourceButton.addEventListener("click", showPackageSource);
  elements.packageMappingToggle.addEventListener("change", refreshPreview);
  elements.packageSelectAll.addEventListener("change", toggleAllPreviewItems);
  elements.packageConflictStrategy.addEventListener("change", updateApplyState);
  elements.applyPackageButton.addEventListener("click", applyPreview);
  elements.importAnotherButton.addEventListener("click", () => {
    if (state.previewProfileId) {
      void returnToSavedStates();
    } else {
      resetImport();
    }
  });
  elements.undoPackageButton.addEventListener("click", undoBatch);

  function open() {
    state.previewProfileId = "";
    source.open();
    showPackageSource();
    updateLabels();
  }

  function getTitle() {
    return state.previewProfileId ? t("Restore snapshot") : t("Import");
  }

  function updateLabels() {
    const restoringSnapshot = Boolean(state.previewProfileId);
    elements.applyPackageButton.textContent = restoringSnapshot ? t("Restore selected items") : t("Apply selected");
    elements.undoPackageButton.textContent = restoringSnapshot ? t("Undo restore") : t("Undo batch");
    elements.importAnotherButton.textContent = restoringSnapshot ? t("Back to snapshots") : t("Import another");
  }

  async function refreshPreview() {
    if (!state.dataPackage) {
      return;
    }
    setBusy(true);
    try {
      state.preview = await onPreview(state.dataPackage, {
        mapSourceToTarget: elements.packageMappingToggle.checked
      });
      state.selectedIds = new Set(
        state.preview.items.filter((item) => item.writeable).map((item) => item.id)
      );
      renderPreview();
      elements.packageImportSource.hidden = true;
      elements.packageResult.hidden = true;
      elements.packagePreview.hidden = false;
    } catch (error) {
      showPackageSource();
      source.showError(error?.message || t("Failed to build import preview."));
      if (dialog.open) showTransferError(elements.packageInputError, error);
    } finally {
      setBusy(false);
    }
  }

  function renderPreview() {
    const preview = state.preview;
    elements.backToSavedStatesButton.hidden = !state.previewProfileId;
    elements.packagePreviewSource.textContent = preview.source.origin;
    elements.packagePreviewTarget.textContent = t`Target: ${preview.target.origin}`;
    elements.packageMappingControl.hidden = !preview.requiresMapping;
    elements.packagePreviewCounts.replaceChildren(
      ...["new", "modified", "same", "conflict", "unsupported"].map((status) => {
        const count = document.createElement("div");
        count.className = "preview-count";
        const value = document.createElement("strong");
        value.textContent = String(preview.counts[status]);
        const label = document.createElement("span");
        label.textContent = STATUS_LABELS[status];
        count.append(value, label);
        return count;
      })
    );
    const orderedItems = [...preview.items].sort((left, right) => {
      const ranks = { new: 0, modified: 1, conflict: 2, unsupported: 3, same: 4 };
      return ranks[left.status] - ranks[right.status];
    });
    elements.packagePreviewList.replaceChildren(...orderedItems.map(createPreviewItem));
    updatePreviewSelection();
  }

  function createPreviewItem(item) {
    const row = document.createElement("label");
    row.className = "preview-item";
    row.dataset.previewId = item.id;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.selectedIds.has(item.id);
    input.disabled = !item.writeable;
    input.addEventListener("change", () => {
      if (input.checked) {
        state.selectedIds.add(item.id);
      } else {
        state.selectedIds.delete(item.id);
      }
      updatePreviewSelection();
    });
    const kind = document.createElement("span");
    kind.className = "preview-item-kind";
    kind.textContent = KIND_LABELS[item.kind];
    const copy = document.createElement("span");
    copy.className = "preview-item-copy";
    const name = document.createElement("strong");
    name.textContent = item.name;
    const detail = document.createElement("span");
    detail.textContent = getPreviewDetail(item);
    detail.title = detail.textContent;
    copy.append(name, detail);
    const status = document.createElement("span");
    status.className = `preview-status is-status-${item.status}`;
    status.textContent = STATUS_LABELS[item.status];
    row.append(input, kind, copy, status);
    return row;
  }

  function getPreviewDetail(item) {
    if (item.reason) {
      return item.reason;
    }
    if (item.current) {
      return `${truncate(item.current.value)} -> ${truncate(item.incoming.value)}`;
    }
    return truncate(item.incoming.value);
  }

  function toggleAllPreviewItems() {
    const writeable = state.preview?.items.filter((item) => item.writeable) || [];
    if (elements.packageSelectAll.checked) {
      writeable.forEach((item) => state.selectedIds.add(item.id));
    } else {
      writeable.forEach((item) => state.selectedIds.delete(item.id));
    }
    for (const input of elements.packagePreviewList.querySelectorAll('input[type="checkbox"]:not(:disabled)')) {
      input.checked = state.selectedIds.has(input.closest(".preview-item").dataset.previewId);
    }
    updatePreviewSelection();
  }

  function updatePreviewSelection() {
    const writeable = state.preview?.items.filter((item) => item.writeable) || [];
    const selectedCount = writeable.filter((item) => state.selectedIds.has(item.id)).length;
    elements.packageSelectionCount.textContent = t`${selectedCount} selected`;
    elements.packageSelectAll.checked = writeable.length > 0 && selectedCount === writeable.length;
    elements.packageSelectAll.indeterminate = selectedCount > 0 && selectedCount < writeable.length;
    updateApplyState();
  }

  function updateApplyState() {
    elements.applyPackageButton.disabled = isBusy() || state.selectedIds.size === 0;
  }

  async function applyPreview() {
    if (!state.preview || state.selectedIds.size === 0) {
      return;
    }
    const restoringSnapshot = Boolean(state.previewProfileId);
    setBusy(true);
    elements.packagePreview.hidden = true;
    elements.packageResult.hidden = false;
    elements.packageResultTitle.textContent = restoringSnapshot ? t("Restoring snapshot") : t("Applying site data");
    elements.packageResultSummary.textContent = t("Preparing batch");
    elements.packageResultList.replaceChildren();
    elements.packageProgress.max = 1;
    elements.packageProgress.value = 0;
    elements.undoPackageButton.hidden = true;
    try {
      const outcome = await onApply(state.preview, {
        strategy: elements.packageConflictStrategy.value,
        selectedIds: [...state.selectedIds],
        onProgress: updateProgress
      });
      renderResult(outcome.result, restoringSnapshot ? t("Snapshot restore complete") : t("Import complete"));
      elements.undoPackageButton.hidden = !outcome.canUndo;
      if (dialog.open && !restoringSnapshot) showImportFeedback(elements.resultHeading, outcome.result);
    } catch (error) {
      elements.packageResultTitle.textContent = restoringSnapshot ? t("Snapshot restore failed") : t("Import failed");
      elements.packageResultSummary.textContent = error?.message || t("The batch could not be applied.");
      if (dialog.open && !restoringSnapshot) showTransferError(elements.resultHeading, error);
    } finally {
      setBusy(false);
    }
  }

  function updateProgress({ completed, total }) {
    elements.packageProgress.max = Math.max(total, 1);
    elements.packageProgress.value = completed;
    elements.packageResultSummary.textContent = t`${completed} of ${total}`;
  }

  function renderResult(result, title) {
    const entries = [
      ...result.success.map((entry) => ({ ...entry, status: "success", message: t("Written") })),
      ...result.failed.map((entry) => ({ ...entry, status: "failed", message: entry.error.message })),
      ...result.skipped.map((entry) => ({ ...entry, status: "skipped", message: entry.reason }))
    ];
    const counts = {
      success: result.success.length,
      failed: result.failed.length,
      skipped: result.skipped.length
    };
    elements.packageResultTitle.textContent = title;
    elements.packageResultSummary.textContent = t`${counts.success} succeeded, ${counts.failed} failed, ${counts.skipped} skipped`;
    elements.packageProgress.max = Math.max(entries.length, 1);
    elements.packageProgress.value = entries.length;
    elements.packageResultList.replaceChildren(...entries.map(createResultItem));
  }

  function createResultItem(entry) {
    const item = entry.item?.item || entry.item;
    const row = document.createElement("div");
    row.className = "result-item";
    const kind = document.createElement("span");
    kind.className = "result-item-kind";
    kind.textContent = KIND_LABELS[item?.kind] || t("Item");
    const copy = document.createElement("span");
    copy.className = "result-item-copy";
    const name = document.createElement("strong");
    name.textContent = item?.name || item?.incoming?.name || item?.incoming?.key || t("Site data item");
    const message = document.createElement("span");
    message.textContent = entry.message;
    message.title = entry.message;
    copy.append(name, message);
    const status = document.createElement("span");
    status.className = `result-status is-status-${entry.status}`;
    status.textContent = { success: t("success"), failed: t("failed"), skipped: t("skipped") }[entry.status] || entry.status;
    row.append(kind, copy, status);
    return row;
  }

  async function undoBatch() {
    const restoringSnapshot = Boolean(state.previewProfileId);
    setBusy(true);
    elements.packageResultTitle.textContent = restoringSnapshot ? t("Undoing restore") : t("Undoing import");
    try {
      const outcome = await onUndo({ onProgress: updateProgress });
      const title = restoringSnapshot ? t("Restore undone") : t("Import undone");
      renderResult(outcome.result, outcome.complete ? title : t("Undo incomplete"));
      elements.undoPackageButton.hidden = outcome.complete;
    } catch (error) {
      elements.packageResultTitle.textContent = t("Undo failed");
      elements.packageResultSummary.textContent = error?.message
        || (restoringSnapshot ? t("Could not undo the restore.") : t("The batch could not be undone."));
    } finally {
      setBusy(false);
    }
  }

  function showPackageSource() {
    state.dataPackage = null;
    state.preview = null;
    state.selectedIds.clear();
    if (state.previewProfileId) {
      state.previewProfileId = "";
      updateLabels();
      onShowImport();
    }
    elements.packageImportSource.hidden = false;
    elements.packagePreview.hidden = true;
    elements.packageResult.hidden = true;
  }

  function resetImport() {
    state.previewProfileId = "";
    source.reset();
    elements.packageMappingToggle.checked = false;
    showPackageSource();
  }

  async function prepareProfile(profile, inputs, mapSourceToTarget) {
    state.dataPackage = await onResolveProfile(profile, inputs);
    state.previewProfileId = profile.id;
    elements.packageConflictStrategy.value = profile.defaultConflictStrategy;
    elements.packageMappingToggle.checked = mapSourceToTarget;
    source.showProfile(state.dataPackage);
    updateLabels();
    onShowImport();
    await refreshPreview();
  }

  async function returnToSavedStates() {
    if (isBusy() || !state.previewProfileId) {
      return;
    }
    const focusProfileId = state.previewProfileId;
    resetImport();
    await onBackToProfiles(focusProfileId);
  }

  function localize() {
    updateLabels();
    source.localize();
    if (state.preview) renderPreview();
  }

  return { open, getTitle, focus: source.focus, updateApplyState, prepareProfile, localize };
}

function getElements(dialog) {
  const byId = (id) => dialog.querySelector(`#${id}`);
  return {
    packageImportSource: byId("packageImportSource"),
    packagePreview: byId("packagePreview"),
    packagePreviewSource: byId("packagePreviewSource"),
    packagePreviewTarget: byId("packagePreviewTarget"),
    backToSavedStatesButton: byId("backToSavedStatesButton"),
    changePackageSourceButton: byId("changePackageSourceButton"),
    packageMappingControl: byId("packageMappingControl"),
    packageMappingToggle: byId("packageMappingToggle"),
    packagePreviewCounts: byId("packagePreviewCounts"),
    packageSelectAll: byId("packageSelectAll"),
    packageSelectionCount: byId("packageSelectionCount"),
    packageConflictStrategy: byId("packageConflictStrategy"),
    packagePreviewList: byId("packagePreviewList"),
    applyPackageButton: byId("applyPackageButton"),
    packageResult: byId("packageResult"),
    resultHeading: dialog.querySelector(".result-heading"),
    packageInputError: byId("packageInputError"),
    packageResultTitle: byId("packageResultTitle"),
    packageResultSummary: byId("packageResultSummary"),
    packageProgress: byId("packageProgress"),
    packageResultList: byId("packageResultList"),
    undoPackageButton: byId("undoPackageButton"),
    importAnotherButton: byId("importAnotherButton")
  };
}

function truncate(value, maxLength = 90) {
  const text = String(value ?? "");
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}
