import { t } from "../shared/i18n.js";
import { assertImportSize, parseSiteDataPackage } from "../shared/site-data-package.js";
import { parseNetscapeCookieFile } from "../shared/netscape-cookies.js";
import { showImportFeedback, showTransferError } from "./popup-transfer-feedback.js";

export function createImportSource({ dialog, getContext, setBusy, isBusy, onQuickImport, onPackage }) {
  const elements = getElements(dialog);
  let readVersion = 0;

  elements.quickImportButton.addEventListener("click", importQuickEntries);
  elements.quickEntryAddButton.addEventListener("click", addQuickEntryRow);
  elements.quickEntryRows.addEventListener("click", removeQuickEntryRow);
  elements.quickEntryRows.addEventListener("input", () => setFeedback(elements.quickImportError));
  elements.choosePackageFileButton.addEventListener("click", () => elements.packageFileInput.click());
  elements.packageFileInput.addEventListener("change", readSelectedFile);
  elements.packageFileDropzone.addEventListener("dragenter", handlePackageFileDrag);
  elements.packageFileDropzone.addEventListener("dragover", handlePackageFileDrag);
  elements.packageFileDropzone.addEventListener("dragleave", handlePackageFileDragLeave);
  elements.packageFileDropzone.addEventListener("drop", importDroppedPackageFile);
  for (const input of elements.packageImportFormatInputs) {
    input.addEventListener("change", () => {
      readVersion++;
      updateImportFormat();
    });
  }
  elements.previewPackageButton.addEventListener("click", previewTextPackage);
  elements.packageTextInput.addEventListener("input", () => {
    readVersion++;
    setFeedback(elements.packageInputError);
  });
  dialog.addEventListener("close", () => { readVersion++; });

  function open() {
    setFormat(elements.packageImportFormatInputs, "quick");
    resetQuickImport();
    updateQuickImportContext();
    updateImportFormat();
    elements.packageImportView.scrollTop = 0;
  }

  function resetQuickImport() {
    elements.quickEntryRows.replaceChildren(createQuickEntryRow());
    setFeedback(elements.quickImportError);
    updateQuickEntryRows();
  }

  function createQuickEntryRow() {
    return elements.quickEntryRowTemplate.content.firstElementChild.cloneNode(true);
  }

  function addQuickEntryRow() {
    const row = createQuickEntryRow();
    elements.quickEntryRows.append(row);
    updateQuickEntryRows();
    row.querySelector(".cookie-import-name").focus();
  }

  function removeQuickEntryRow(event) {
    const button = event.target.closest(".cookie-import-remove");
    const row = button?.closest(".cookie-import-row");
    if (!row) {
      return;
    }
    const nextFocus = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    updateQuickEntryRows();
    nextFocus?.querySelector(".cookie-import-name")?.focus();
  }

  function updateQuickEntryRows() {
    const cookies = getContext().currentKind === "cookies";
    const nameLabel = cookies ? t("Cookie name") : t("Storage key");
    const valueLabel = cookies ? t("Cookie value") : t("Storage value");
    const rows = Array.from(elements.quickEntryRows.querySelectorAll(".cookie-import-row"));
    rows.forEach((row, index) => {
      const nameInput = row.querySelector(".cookie-import-name");
      const valueInput = row.querySelector(".cookie-import-value");
      nameInput.placeholder = nameLabel;
      valueInput.placeholder = valueLabel;
      nameInput.setAttribute("aria-label", `${nameLabel} ${index + 1}`);
      valueInput.setAttribute("aria-label", `${valueLabel} ${index + 1}`);
      row.querySelector(".cookie-import-remove").hidden = rows.length === 1;
    });
  }

  function readQuickEntryRows() {
    return Array.from(elements.quickEntryRows.querySelectorAll(".cookie-import-row"), (row) => ({
      name: row.querySelector(".cookie-import-name").value,
      value: row.querySelector(".cookie-import-value").value
    }));
  }

  function updateQuickImportContext() {
    const context = getContext();
    const cookies = context.currentKind === "cookies";
    elements.quickEntryTitle.textContent = {
      cookies: t("Cookies"),
      localStorage: t("Local Storage"),
      sessionStorage: t("Session Storage")
    }[context.currentKind] || context.currentViewLabel;
    elements.quickEntryNameColumn.textContent = cookies ? t("Name") : t("Key");
    elements.quickEntryValueColumn.textContent = t("Value");
    updateQuickEntryRows();
  }

  function focusQuickImport() {
    if (getImportFormat() !== "quick") {
      return;
    }
    elements.quickEntryRows.querySelector(".cookie-import-name")?.focus();
  }

  async function importQuickEntries() {
    const input = readQuickEntryRows();
    setFeedback(elements.quickImportError);
    setBusy(true);
    try {
      const result = await onQuickImport(input);
      if (!dialog.open) return;
      dialog.close("imported");
      showImportFeedback(dialog.ownerDocument.getElementById("importButton"), result);
    } catch (error) {
      setFeedback(elements.quickImportError, error?.message || t("Enter valid site data."));
      if (dialog.open) showTransferError(elements.quickImportButton, error);
      const rows = Array.from(elements.quickEntryRows.querySelectorAll(".cookie-import-row"));
      rows[Number.isInteger(error?.rowIndex) ? error.rowIndex : 0]
        ?.querySelector(".cookie-import-name")?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function readSelectedFile() {
    const [file] = elements.packageFileInput.files || [];
    if (!file) {
      return;
    }
    await loadPackageFile(file);
    elements.packageFileInput.value = "";
  }

  function handlePackageFileDrag(event) {
    if (!isFileDrag(event) || isBusy()) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    elements.packageFileDropzone.classList.add("is-dragging");
  }

  function handlePackageFileDragLeave(event) {
    if (event.relatedTarget && elements.packageFileDropzone.contains(event.relatedTarget)) {
      return;
    }
    elements.packageFileDropzone.classList.remove("is-dragging");
  }

  async function importDroppedPackageFile(event) {
    if (!isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    elements.packageFileDropzone.classList.remove("is-dragging");
    if (isBusy()) {
      return;
    }
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length !== 1) {
      setFeedback(elements.packageInputError, t("Drop one import file at a time."));
      showTransferError(elements.packageFileDropzone);
      return;
    }
    await loadPackageFile(files[0]);
  }

  async function loadPackageFile(file) {
    const version = ++readVersion;
    elements.packageTextInput.value = "";
    setFeedback(elements.packageInputError);
    try {
      assertImportSize(file.size);
      const text = await file.text();
      if (version !== readVersion) return;
      if (/\.json$/i.test(file.name)) {
        setFormat(elements.packageImportFormatInputs, "json");
      } else if (/^\s*# (?:Netscape HTTP Cookie File|HTTP Cookie File)/i.test(text) || /\t(?:TRUE|FALSE)\t/i.test(text)) {
        if (getContext().currentKind !== "cookies") {
          throw new Error(t("Netscape / cURL files can only be imported from Cookies."));
        }
        setFormat(elements.packageImportFormatInputs, "netscape");
      }
      elements.packageFileName.textContent = file.name;
      elements.packageFileName.title = file.name;
      elements.packageTextInput.value = text;
      updateImportFormat();
    } catch (error) {
      if (version !== readVersion) return;
      setFormat(elements.packageImportFormatInputs, "json");
      reset();
      setFeedback(elements.packageInputError, error?.message || t("Failed to read the selected file."));
      showTransferError(elements.choosePackageFileButton, error);
    }
  }

  async function previewTextPackage() {
    readVersion++;
    setFeedback(elements.packageInputError);
    try {
      const dataPackage = getImportFormat() === "netscape"
        ? parseNetscapeCookieFile(elements.packageTextInput.value, {
          sourceUrl: getContext().targetUrl,
          storeId: getContext().cookieStoreId
        })
        : parseSiteDataPackage(elements.packageTextInput.value);
      await onPackage(dataPackage);
    } catch (error) {
      setFeedback(elements.packageInputError, error?.message || t("Invalid site data package."));
      showTransferError(elements.previewPackageButton, error);
    }
  }

  function reset() {
    readVersion++;
    elements.packageTextInput.value = "";
    elements.packageFileInput.value = "";
    elements.packageFileName.textContent = t("or drop a file here");
    elements.packageFileName.title = "";
    elements.packageFileDropzone.classList.remove("is-dragging");
    updateImportFormat();
  }

  function showProfile(dataPackage) {
    readVersion++;
    setFormat(elements.packageImportFormatInputs, "json");
    updateImportFormat();
    elements.packageTextInput.value = JSON.stringify(dataPackage, null, 2);
  }

  function updateImportFormat() {
    const cookies = getContext().currentKind === "cookies";
    let format = getImportFormat();
    if (!cookies && format === "netscape") {
      setFormat(elements.packageImportFormatInputs, "quick");
      format = "quick";
    }
    const quick = format === "quick";
    const netscape = format === "netscape";
    elements.netscapeImportFormatLabel.hidden = !cookies;
    elements.packageImportFormatSwitch.classList.toggle("is-storage", !cookies);
    elements.quickImportFields.hidden = !quick;
    elements.packageImportFields.hidden = quick;
    elements.packageInputLabel.textContent = netscape ? t("Netscape cookie jar") : t("Package JSON");
    elements.packageTextInput.placeholder = netscape
      ? t("Paste Netscape / cURL cookie data")
      : t("Paste a site data package");
    elements.packageFileInput.accept = netscape
      ? "text/plain,.txt,.cookies"
      : "application/json,.json";
    elements.packageImportFormatNote.hidden = !netscape;
    setFeedback(elements.quickImportError);
    setFeedback(elements.packageInputError);
    if (quick && dialog.open) {
      focusQuickImport();
    }
  }

  function getImportFormat() {
    return getFormat(elements.packageImportFormatInputs);
  }

  function showError(message) {
    setFeedback(elements.packageInputError, message);
  }

  return { open, focus: focusQuickImport, reset, showProfile, showError, localize: updateQuickImportContext };
}

function getElements(dialog) {
  const byId = (id) => dialog.querySelector(`#${id}`);
  return {
    packageImportView: byId("packageImportView"),
    packageImportFormatSwitch: byId("packageImportFormatSwitch"),
    packageImportFormatInputs: Array.from(dialog.querySelectorAll('input[name="packageImportFormat"]')),
    quickImportFields: byId("quickImportFields"),
    quickEntryTitle: byId("quickEntryTitle"),
    quickEntryNameColumn: byId("quickEntryNameColumn"),
    quickEntryValueColumn: byId("quickEntryValueColumn"),
    quickImportButton: byId("quickImportButton"),
    quickImportError: byId("quickImportError"),
    quickEntryAddButton: byId("quickEntryAddButton"),
    quickEntryRows: byId("quickEntryRows"),
    quickEntryRowTemplate: byId("quickEntryRowTemplate"),
    packageImportFields: byId("packageImportFields"),
    packageInputLabel: byId("packageInputLabel"),
    packageImportFormatNote: byId("packageImportFormatNote"),
    packageTextInput: byId("packageTextInput"),
    packageFileInput: byId("packageFileInput"),
    packageFileDropzone: byId("packageFileDropzone"),
    choosePackageFileButton: byId("choosePackageFileButton"),
    packageFileName: byId("packageFileName"),
    previewPackageButton: byId("previewPackageButton"),
    packageInputError: byId("packageInputError"),
    netscapeImportFormatLabel: byId("netscapeImportFormatLabel")
  };
}

function setFeedback(element, message = "", type = "error") {
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("is-error", type === "error");
}

function isFileDrag(event) {
  return Array.from(event.dataTransfer?.types || []).includes("Files");
}

function getFormat(inputs) {
  return inputs.find((input) => input.checked)?.value || "json";
}

function setFormat(inputs, format) {
  const input = inputs.find((item) => item.value === format);
  if (input) {
    input.checked = true;
  }
}
