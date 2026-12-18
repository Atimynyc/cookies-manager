import { t } from "../shared/i18n.js";
import { classifyValueType } from "../shared/value-tools.js";

const displayedRows = new WeakMap();

export function renderDataTable({ tableBody, rows, incremental = false, ...options }) {
  if (!incremental) {
    const fragment = document.createDocumentFragment();
    rows.forEach((row, index) => fragment.append(createDataRow(row, options, index + 1)));
    tableBody.replaceChildren(fragment);
    return;
  }

  // Remove missing rows first so a deletion never moves the remaining rows.
  const visible = new Set(rows.map(row => row.id));
  const existing = new Map();
  for (const tr of Array.from(tableBody.rows)) {
    if (visible.has(tr.dataset.itemId)) existing.set(tr.dataset.itemId, tr);
    else tr.remove();
  }

  let next = tableBody.firstElementChild;
  rows.forEach((row, index) => {
    const rowNumber = index + 1;
    const tr = existing.get(row.id);
    if (tr) updateDataRow(tr, row, options, rowNumber);
    if (tr === next) next = tr.nextElementSibling;
    else tableBody.insertBefore(tr || createDataRow(row, options, rowNumber), next);
  });
}

function createDataRow(row, { selectedId, selectedIds, favoriteIds, onSelect, onToggle }, rowNumber) {
  const { id } = row;
  const tr = document.createElement("tr");
  tr.tabIndex = 0;
  tr.dataset.itemId = id;
  tr.dataset.cookieId = id;
  tr.className = [
    id === selectedId ? "is-selected" : "",
    selectedIds.has(id) ? "is-checked" : ""
  ].filter(Boolean).join(" ");
  tr.addEventListener("click", () => onSelect(id, tr));
  tr.addEventListener("keydown", (event) => {
    if (event.target !== tr) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(id, tr);
    }
  });

  tr.append(
    createSelectCell(row, selectedIds, onToggle, tr, rowNumber),
    createNameCell(row, favoriteIds),
    createValueCell(row.value),
    createCell(row.domain),
    createCell(row.path),
    createCell(row.expires),
    createFlagCell(row),
    createCell(`${row.size} B`, t`${row.size} bytes`)
  );
  displayedRows.set(tr, { row, favorite: favoriteIds.has(id), rowNumber });
  return tr;
}

function updateDataRow(tr, row, { selectedId, selectedIds, favoriteIds }, rowNumber) {
  const { row: previous, favorite, rowNumber: previousRowNumber } = displayedRows.get(tr);
  const checked = selectedIds.has(row.id);
  tr.classList.toggle("is-selected", row.id === selectedId);
  tr.classList.toggle("is-checked", checked);
  const checkbox = tr.cells[0].querySelector("input[type=checkbox]");
  if (checkbox.checked !== checked) checkbox.checked = checked;
  const control = tr.cells[0].querySelector(".select-control");
  control.classList.toggle("is-selected", checked);
  const rowLabel = tr.cells[0].querySelector(".select-index");
  if (rowLabel && rowLabel.textContent !== String(rowNumber)) rowLabel.textContent = String(rowNumber);

  const isFavorite = favoriteIds.has(row.id);
  if (previous.name !== row.name || previousRowNumber !== rowNumber) {
    checkbox.setAttribute("aria-label", `${t`Select ${row.name}`} (${rowNumber})`);
    tr.cells[0].querySelector(".select-control").title = t`Row ${rowNumber}: ${row.name}`;
  }
  if (previous.name !== row.name || favorite !== isFavorite) tr.cells[1].replaceWith(createNameCell(row, favoriteIds));
  if (previous.value !== row.value) tr.cells[2].replaceWith(createValueCell(row.value));
  if (previous.domain !== row.domain) tr.cells[3].replaceWith(createCell(row.domain));
  if (previous.path !== row.path) tr.cells[4].replaceWith(createCell(row.path));
  if (previous.expires !== row.expires) tr.cells[5].replaceWith(createCell(row.expires));
  if (previous.httpOnly !== row.httpOnly || previous.secure !== row.secure || previous.partitioned !== row.partitioned) {
    tr.cells[6].replaceWith(createFlagCell(row));
  }
  if (previous.size !== row.size) tr.cells[7].replaceWith(createCell(`${row.size} B`, t`${row.size} bytes`));
  displayedRows.set(tr, { row, favorite: isFavorite, rowNumber });
}

function createValueCell(value) {
  const text = String(value ?? "");
  const type = classifyValueType(text);
  const td = document.createElement("td");
  const content = document.createElement("span");
  const valueText = document.createElement("span");

  td.className = "value-cell";
  td.title = text;
  content.className = "value-cell-content";
  valueText.className = "value-cell-text";
  valueText.textContent = text;

  if (type) {
    const label = type === "jwt" ? t("JWT value") : t("JSON value");
    const indicator = document.createElement("span");
    indicator.className = `value-type-indicator value-type-${type}`;
    indicator.textContent = type === "jwt" ? "JWT" : "JSON";
    indicator.title = label;
    indicator.setAttribute("role", "img");
    indicator.setAttribute("aria-label", label);
    content.append(indicator);
  }

  content.append(valueText);
  td.append(content);
  return td;
}

function createNameCell(row, favoriteIds) {
  const td = document.createElement("td");
  const favorite = favoriteIds.has(row.id);
  const content = document.createElement("span");
  const name = document.createElement("span");

  td.className = "name-cell";
  td.title = row.name || "";
  content.className = "name-cell-content";
  name.className = "name-cell-text";
  name.textContent = row.name || "";
  if (favorite) {
    const indicator = document.createElement("span");
    const icon = document.createElement("img");
    indicator.className = "favorite-indicator";
    indicator.title = t("Favorite");
    indicator.setAttribute("aria-label", t("Favorite"));
    icon.className = "favorite-brand-icon";
    icon.src = "../../assets/icon-16.png";
    icon.alt = "";
    icon.width = 20;
    icon.height = 20;
    indicator.append(icon);
    content.append(indicator);
  }
  content.append(name);
  td.append(content);
  return td;
}

function createSelectCell({ id, name }, selectedIds, onToggle, rowElement, rowNumber) {
  const td = document.createElement("td");
  const checkbox = document.createElement("input");
  const rowLabel = document.createElement("span");
  td.className = "select-cell";
  const control = document.createElement("span");
  control.className = "select-control";
  control.classList.toggle("is-selected", checkbox.checked);
  control.title = t`Row ${rowNumber}: ${name}`;
  checkbox.type = "checkbox";
  checkbox.checked = selectedIds.has(id);
  checkbox.setAttribute("aria-label", `${t`Select ${name}`} (${rowNumber})`);
  checkbox.addEventListener("click", (event) => event.stopPropagation());
  checkbox.addEventListener("change", () => {
    control.classList.toggle("is-selected", checkbox.checked);
    onToggle(id, checkbox.checked, rowElement);
  });
  rowLabel.className = "select-index";
  rowLabel.setAttribute("aria-hidden", "true");
  rowLabel.textContent = String(rowNumber);
  control.append(checkbox, rowLabel);
  td.append(control);
  return td;
}

function createCell(text, title = text, className = "") {
  const td = document.createElement("td");
  td.textContent = text || "";
  td.title = title || "";
  td.className = className;
  return td;
}

function createFlagCell(row) {
  const td = document.createElement("td");
  const flags = [
    row.httpOnly ? ["Http", "HttpOnly"] : null,
    row.secure ? ["Sec", "Secure"] : null,
    row.partitioned ? ["Part", "Partitioned"] : null
  ].filter(Boolean);

  if (flags.length === 0) {
    td.textContent = "-";
    return td;
  }

  const stack = document.createElement("span");
  stack.className = "flag-stack";
  for (const [label, title] of flags) {
    const badge = document.createElement("span");
    badge.className = "flag";
    badge.textContent = label;
    badge.title = title;
    stack.append(badge);
  }
  td.append(stack);
  return td;
}
