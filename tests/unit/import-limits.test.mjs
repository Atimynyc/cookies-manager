import test from "node:test";
import assert from "node:assert/strict";
import {
  createSiteDataPackage,
  IMPORT_LIMITS,
  parseSiteDataPackage,
  tryParseSiteDataPackage
} from "../../src/shared/site-data-package.js";
import { normalizeSiteProfiles, resolveSiteProfileVariables } from "../../src/shared/site-profiles.js";

const emptyPackage = () => createSiteDataPackage({ url: "https://example.test/app" });
const cookie = { name: "flag", value: "on", domain: "example.test" };
const entry = { key: "flag", value: "on" };

function rejected(input, code, path) {
  const result = tryParseSiteDataPackage(input);
  assert.equal(result.success, false);
  assert.equal(result.data, null);
  assert.equal(result.error.code, code);
  assert.equal(result.error.path, path);
  return result.error;
}

test("JSON import measures UTF-8 bytes before parsing, including whitespace and multibyte text", () => {
  const data = emptyPackage();
  data.data.localStorage.push({ key: "key", value: "\u4e2d".repeat(700000) });
  const text = JSON.stringify(data);
  const exact = text + " ".repeat(IMPORT_LIMITS.bytes - Buffer.byteLength(text));
  assert.equal(parseSiteDataPackage(exact).data.localStorage.length, 1);
  rejected(exact + " ", "IMPORT_TOO_LARGE", "");
  rejected("{".repeat(IMPORT_LIMITS.bytes + 1), "IMPORT_TOO_LARGE", "");
});

test("JSON import counts all three arrays before normalizing any entry", () => {
  const data = emptyPackage();
  data.data.cookies.push(cookie);
  data.data.localStorage = Array(IMPORT_LIMITS.items - 2).fill(entry);
  data.data.sessionStorage.push(entry);
  data.count = 1;
  assert.equal(parseSiteDataPackage(data).data.cookies.length, 1);
  data.data.sessionStorage.push(null);
  rejected(data, "IMPORT_TOO_MANY_ITEMS", "data");
  rejected(JSON.stringify(data), "IMPORT_TOO_MANY_ITEMS", "data");
});

test("import field limits cover metadata, cookie attributes, partition keys and storage aliases", () => {
  const limit = "x".repeat(IMPORT_LIMITS.fieldLength);
  const longer = limit + "x";
  const data = emptyPackage();
  data.data.cookies.push({ ...cookie, name: limit });
  data.data.localStorage.push({ ...entry, key: limit });
  assert.equal(parseSiteDataPackage(data).data.cookies[0].name, limit);
  for (const [field, value] of [
    ["name", longer], ["domain", longer], ["path", longer], ["storeId", longer],
    ["sameSite", longer], ["partitionKey.topLevelSite", { topLevelSite: longer }]
  ]) {
    data.data.cookies[0] = { ...cookie, [field.split(".")[0]]: value };
    rejected(data, "IMPORT_FIELD_TOO_LONG", "data.cookies[0]." + field);
  }
  data.data.cookies = [];
  data.data.sessionStorage.push({ raw: { name: longer, value: "" } });
  rejected(data, "IMPORT_FIELD_TOO_LONG", "data.sessionStorage[0].name");
  data.data.sessionStorage = [];
  data.data.localStorage.push({ ...entry, origin: longer });
  rejected(data, "IMPORT_FIELD_TOO_LONG", "data.localStorage[1].origin");
  data.source.url = longer;
  rejected(data, "IMPORT_FIELD_TOO_LONG", "source.url");
});

test("single values have a separate limit and errors do not echo their contents", () => {
  for (const kind of ["cookies", "localStorage", "sessionStorage"]) {
    const data = emptyPackage();
    const value = "x".repeat(IMPORT_LIMITS.valueLength);
    data.data[kind].push({ ...(kind === "cookies" ? cookie : entry), value });
    assert.equal(parseSiteDataPackage(data).data[kind][0].value.length, value.length);
    data.data[kind][0].value += "sensitive";
    const error = rejected(JSON.stringify(data), "IMPORT_FIELD_TOO_LONG", `data.${kind}[0].value`);
    assert.doesNotMatch(error.message, /sensitive/);
  }
});

test("JSON import refuses nested cookie trees before cloning arbitrary attributes", () => {
  const data = emptyPackage();
  data.data.cookies.push({ ...cookie, partitionKey: { topLevelSite: { nested: true } } });
  rejected(data, "INVALID_SITE_DATA_PACKAGE", "data.cookies[0].partitionKey.topLevelSite");
});

test("import rejects string and array storage entries before spreading their contents", () => {
  const data = emptyPackage();
  for (const malformed of ["x".repeat(100000), ["key", "value"]]) {
    data.data.localStorage = [malformed];
    rejected(JSON.stringify(data), "INVALID_SITE_DATA_PACKAGE", "data.localStorage[0]");
  }
});

test("older saved snapshots above the import budget stay readable and restorable", () => {
  const value = "x".repeat(IMPORT_LIMITS.valueLength + 1);
  const dataPackage = createSiteDataPackage({ url: "https://example.test", localStorage: [{ key: "large", value }] });
  const [profile] = normalizeSiteProfiles([{ id: "legacy", name: "Large", dataPackage }]);
  assert.equal(profile.id, "legacy");
  assert.equal(resolveSiteProfileVariables(profile).data.localStorage[0].value.length, value.length);
  rejected(dataPackage, "IMPORT_FIELD_TOO_LONG", "data.localStorage[0].value");
});
