import assert from "node:assert/strict";
import test from "node:test";
import { createPopupWorkbenchController } from "../../src/popup/popup-workbench-controller.js";

function modules(createSiteDataWorkbench) {
  return [
    { createSiteDataWorkbench },
    { createPopupSiteDataController: () => ({}) },
    {}
  ];
}

test("the workbench loads lazily, ignores reentry until open finishes and reuses its views", async () => {
  const calls = [];
  let finishOpening;
  const pending = new Promise((resolve) => { finishOpening = resolve; });
  const controller = createPopupWorkbenchController({
    loadModules() {
      calls.push("load");
      return modules(() => ({
        open(view) { calls.push(view); return pending; },
        localize() { calls.push("localize"); }
      }));
    }
  });
  await controller.localize();
  assert.deepEqual(calls, []);

  const opening = controller.open("profiles");
  const duplicate = controller.open("export");
  await controller.localize();
  await duplicate;
  await controller.open("import");
  assert.deepEqual(calls, ["load", "profiles", "localize"]);
  finishOpening();
  await opening;
  await controller.open("export");
  assert.deepEqual(calls, ["load", "profiles", "localize", "export"]);
});

test("concurrent localization does not report load errors twice or prevent a later retry", async () => {
  const errors = [];
  const opened = [];
  let attempts = 0;
  const controller = createPopupWorkbenchController({
    showStatus: (...args) => errors.push(args),
    async loadModules() {
      attempts += 1;
      if (attempts === 1) throw new Error("load failed");
      return modules(() => ({
        open(view) {
          if (view === "profiles") throw new Error("profiles unavailable");
          opened.push(view);
        }
      }));
    }
  });
  await Promise.all([controller.open("import"), controller.localize()]);
  await controller.open("profiles");
  await controller.open("export");
  assert.deepEqual(errors, [["load failed", "error"], ["profiles unavailable", "error"]]);
  assert.deepEqual(opened, ["export"]);
  assert.equal(attempts, 2);
});

test("the cached workbench reads fresh site and selection metadata without exposing row values", async () => {
  const site = {
    tab: { url: "https://first.test/" }, dataView: "cookies", cookieStoreId: "0",
    rows: [], selectedIds: new Set()
  };
  const contexts = [];
  const controller = createPopupWorkbenchController({
    site,
    getCurrentView: () => ({ title: site.dataView }),
    getRowLocation: (row) => row.origin,
    loadModules: () => modules(({ getContext }) => ({
      open() { contexts.push(getContext()); }
    }))
  });
  await controller.open("import");
  site.tab = { url: "https://second.test/page" };
  site.dataView = "localStorage";
  site.cookieStoreId = "1";
  site.rows = [{ id: "a", name: "key", origin: "https://second.test", raw: { value: "private" } }];
  site.selectedIds = new Set(["a"]);
  await controller.open("export");
  assert.equal(contexts[0].targetUrl, "https://first.test/");
  assert.deepEqual(contexts[1], {
    targetUrl: "https://second.test/page",
    targetLabel: "second.test \u00b7 localStorage",
    currentViewLabel: "localStorage",
    currentKind: "localStorage",
    currentCount: 1,
    selectedCount: 1,
    selectedIds: ["a"],
    currentRows: [{ id: "a", name: "key", location: "https://second.test", kind: "localStorage" }],
    cookieStoreId: "1"
  });
});
