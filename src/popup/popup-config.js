import { t } from "../shared/i18n.js";
import {
  compactJsonValue,
  decodeJwtPayload,
  decodeUrlValue,
  encodeUrlValue,
  formatJsonValue
} from "../shared/value-tools.js";

export const VALUE_TOOL_DEFINITIONS = {
  urlDecode: { get title() { return t("URL decoded value"); }, run: decodeUrlValue },
  urlEncode: { get title() { return t("URL encoded value"); }, run: encodeUrlValue },
  jsonFormat: { get title() { return t("Formatted JSON"); }, run: formatJsonValue },
  jsonCompact: { get title() { return t("Compacted JSON"); }, run: compactJsonValue },
  jwt: { get title() { return t("JWT payload"); }, run: decodeJwtPayload }
};

export const DATA_VIEWS = {
  cookies: {
    storageType: "",
    get singular() { return t("cookie"); },
    get plural() { return t("cookies"); },
    get title() { return t("Cookie"); },
    get loadingMessage() { return t("Reading cookies"); },
    get emptyMessage() { return t("No cookies for this page"); },
    get unavailableMessage() { return t("Cookies unavailable"); },
    get unsupportedMessage() { return t("Only http:// and https:// pages support cookie operations."); },
    get readErrorMessage() { return t("Failed to read cookies."); },
    exportKey: "cookies",
    get pairLabel() { return t("cookies"); },
    get tableLabels() { return [t("Name"), t("Value"), t("Domain"), t("Path"), t("Expires"), t("Flags"), t("Size")]; },
    get metaLabels() { return [t("Domain"), t("Path"), t("Expires"), "SameSite", t("Store"), t("Size")]; }
  },
  localStorage: {
    storageType: "local",
    get singular() { return t("local storage item"); },
    get plural() { return t("local storage items"); },
    get title() { return t("Local Storage"); },
    get loadingMessage() { return t("Reading local storage"); },
    get emptyMessage() { return t("No local storage for this page"); },
    get unavailableMessage() { return t("Local storage unavailable"); },
    get unsupportedMessage() { return t("Only http:// and https:// pages support storage operations."); },
    get readErrorMessage() { return t("Failed to read local storage."); },
    exportKey: "items",
    pairLabel: "key=value",
    get tableLabels() { return [t("Key"), t("Value"), t("Origin"), t("Storage"), t("Scope"), t("Flags"), t("Size")]; },
    get metaLabels() { return [t("Origin"), t("Storage"), t("Scope"), "SameSite", t("Type"), t("Size")]; }
  },
  sessionStorage: {
    storageType: "session",
    get singular() { return t("session storage item"); },
    get plural() { return t("session storage items"); },
    get title() { return t("Session Storage"); },
    get loadingMessage() { return t("Reading session storage"); },
    get emptyMessage() { return t("No session storage for this page"); },
    get unavailableMessage() { return t("Session storage unavailable"); },
    get unsupportedMessage() { return t("Only http:// and https:// pages support storage operations."); },
    get readErrorMessage() { return t("Failed to read session storage."); },
    exportKey: "items",
    pairLabel: "key=value",
    get tableLabels() { return [t("Key"), t("Value"), t("Origin"), t("Storage"), t("Scope"), t("Flags"), t("Size")]; },
    get metaLabels() { return [t("Origin"), t("Storage"), t("Scope"), "SameSite", t("Type"), t("Size")]; }
  }
};

export const COLUMN_WIDTHS_VERSION = 3;
export const DEFAULT_COLUMN_WIDTHS = [128.5, 207.5, 130, 84, 116, 92, 58];
export const MIN_COLUMN_WIDTHS = [96, 130, 104, 64, 102, 76, 54];
const PREVIOUS_DEFAULT_COLUMN_WIDTHS = [150, 190, 130, 84, 116, 92, 58];
export const COLUMN_CSS_VARS = [
  "--cookie-col-name",
  "--cookie-col-value",
  "--cookie-col-domain",
  "--cookie-col-path",
  "--cookie-col-expires",
  "--cookie-col-flags",
  "--cookie-col-size"
];

const VALUE_TOOL_MODES = new Set(["none", ...Object.keys(VALUE_TOOL_DEFINITIONS)]);
const MAX_COLUMN_WIDTH = 360;

export function normalizeValueToolMode(mode) {
  return VALUE_TOOL_MODES.has(mode) ? mode : "none";
}

export function normalizeColumnWidths(widths) {
  if (!Array.isArray(widths)) {
    return [...DEFAULT_COLUMN_WIDTHS];
  }

  return DEFAULT_COLUMN_WIDTHS.map((defaultWidth, index) => {
    const width = Number(widths[index]);
    return Number.isFinite(width) ? clampColumnWidth(width, index) : defaultWidth;
  });
}

export function migrateColumnWidths(widths, version) {
  const normalized = normalizeColumnWidths(widths);
  if (Array.isArray(widths) && Number(version) < COLUMN_WIDTHS_VERSION
      && PREVIOUS_DEFAULT_COLUMN_WIDTHS.every((width, index) => Number(widths[index]) === width)) {
    return [...DEFAULT_COLUMN_WIDTHS];
  }
  if (!Array.isArray(widths) || Number(version) >= COLUMN_WIDTHS_VERSION || Number(version) >= 2) {
    return normalized;
  }

  normalized[0] = Math.max(normalized[0], DEFAULT_COLUMN_WIDTHS[0]);
  normalized[1] = Math.max(normalized[1], DEFAULT_COLUMN_WIDTHS[1]);
  return normalized;
}

export function clampColumnWidth(width, index) {
  return Math.min(Math.max(Math.round(width), MIN_COLUMN_WIDTHS[index]), MAX_COLUMN_WIDTH);
}
