import assert from "node:assert/strict";
import test from "node:test";
import { mergeCookieRows, readCookieChanges } from "../../src/popup/popup-data-service.js";
import { toCookieRow } from "../../src/shared/cookie-format.js";

const tab = { url: "https://example.test/app" };
const cookie = {
  name: "sid", value: "before", domain: "example.test", path: "/", storeId: "1",
  session: true, secure: true, httpOnly: false, hostOnly: true, sameSite: "lax"
};

test("a scoped update distinguishes paths and partitions and preserves unrelated rows", () => {
  const partitioned = { ...cookie, partitionKey: { topLevelSite: "https://other.test" } };
  const app = { ...cookie, path: "/app" };
  const rows = [cookie, partitioned, { ...cookie, name: "theme" }, app].map(toCookieRow);
  const updated = { ...partitioned, value: "after" };
  const next = mergeCookieRows(rows, { names: new Set(["sid"]), cookies: [updated, { ...cookie }] });
  assert.equal(next.length, 3);
  assert.equal(next[0], rows[0]);
  assert.deepEqual(next[1], toCookieRow(updated));
  assert.equal(next[2], rows[2]);
  assert.equal(rows[1].value, "before");
});

test("identical snapshots reuse the array and additions are sorted without rebuilding existing rows", () => {
  const rows = [toCookieRow(cookie)];
  for (const names of [new Set(["sid"]), null]) {
    assert.equal(mergeCookieRows(rows, { names, cookies: [{ ...cookie }] }), rows);
  }
  const next = mergeCookieRows(rows, { names: null, cookies: [cookie, { ...cookie, name: "lang" }] });
  assert.deepEqual(next.map(row => row.name), ["lang", "sid"]);
  assert.equal(next[1], rows[0]);
  assert.deepEqual(mergeCookieRows(next, { names: null, cookies: [] }), []);
});

test("flags and expiry changes are applied even if the value stays the same", () => {
  const persistent = { ...cookie, session: false, expirationDate: 1900000000 };
  const rows = [toCookieRow(persistent)];
  for (const change of [{ httpOnly: true }, { secure: false }, { sameSite: "strict" }, { expirationDate: 1900001000 }]) {
    const updated = { ...persistent, ...change };
    const next = mergeCookieRows(rows, { names: new Set(["sid"]), cookies: [updated] });
    assert.deepEqual(next, [toCookieRow(updated)]);
  }
});

function mockCookieReads(t, cookies) {
  const previousChrome = globalThis.chrome;
  const calls = [];
  globalThis.chrome = {
    runtime: {},
    cookies: {
      getAll(details, callback) {
        calls.push(details);
        callback(cookies.filter(item => details.name === undefined || item.name === details.name));
      }
    }
  };
  t.after(() => {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  });
  return calls;
}

test("small batches query only changed names for the current URL and store", async (t) => {
  const lang = { ...cookie, name: "lang" };
  const calls = mockCookieReads(t, [cookie, lang, { ...cookie, name: "other" }]);
  const names = new Set(["sid", "lang"]);
  assert.deepEqual(await readCookieChanges(tab, "1", names), { names, cookies: [cookie, lang] });
  assert.deepEqual(calls, [...names].map(name => ({ url: tab.url, storeId: "1", name })));
});

test("unnamed and bulk updates each read one complete site snapshot", async (t) => {
  const calls = mockCookieReads(t, [cookie]);
  for (const names of [new Set([""]), new Set(Array.from({ length: 9 }, (_, i) => String(i)))]) {
    assert.deepEqual(await readCookieChanges(tab, "1", names), { names: null, cookies: [cookie] });
  }
  assert.deepEqual(calls, [{ url: tab.url, storeId: "1" }, { url: tab.url, storeId: "1" }]);
});

test("cookie-only sites include partitions but exclude subdomains", async (t) => {
  const partitioned = { ...cookie, domain: ".example.test", partitionKey: { topLevelSite: "https://other.test" } };
  const calls = mockCookieReads(t, [cookie, partitioned, { ...cookie, domain: "sub.example.test" }]);
  const names = new Set(["sid"]);
  const result = await readCookieChanges({ ...tab, cookieDomain: true }, "1", names);
  assert.deepEqual(result, { names, cookies: [cookie, partitioned] });
  assert.deepEqual(calls, [{ domain: "example.test", name: "sid", storeId: "1", partitionKey: {} }]);
});
