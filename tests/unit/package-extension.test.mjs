import assert from "node:assert/strict";
import { mkdir, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { unzipSync } from "fflate";
import { packageExtension } from "../../scripts/package-extension.mjs";
import { UI_LANGUAGES } from "../../src/shared/ui-preferences.js";

async function fixture(t) {
  const directory = await mkdtempDisposable(path.join(tmpdir(), "cookie-controller-package-"));
  t.after(() => directory.remove());
  const root = directory.path;
  const manifest = {
    manifest_version: 3,
    version: "1.2.3",
    default_locale: "en",
    background: { service_worker: "src/background/service-worker.js" },
    action: { default_popup: "src/popup/popup.html", default_icon: { 16: "assets/icon-16.png" } },
    side_panel: { default_path: "src/popup/popup.html?surface=sidepanel" },
    icons: { 16: "assets/icon-16.png" }
  };
  const files = [
    "src/shared/example.js", "src/background/service-worker.js",
    "src/popup/popup-bootstrap.js", "src/popup/popup-theme.js", "src/popup/popup.js",
    "src/popup/popup.html", "src/popup/popup.css", "src/popup/popup-themes.css",
    "assets/logo-sliced.svg", "assets/icon-16.png",
    ...UI_LANGUAGES.map(({ value }) => `_locales/${value}/messages.json`)
  ];
  for (const name of files) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{}\r\n");
  }
  await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
  return { root, manifest, files };
}

test("extension ZIP is reproducible across checkout line endings and contains only runtime files", async t => {
  const { root, files } = await fixture(t);
  const first = await packageExtension(root);
  assert.equal(first.archive, path.join(root, "output/package/cookie-controller-1.2.3.zip"));
  const unpacked = unzipSync(await readFile(first.archive));
  assert.deepEqual(Object.keys(unpacked), [...files, "manifest.json"].sort());
  assert.equal(Buffer.from(unpacked["src/shared/example.js"]).toString(), "{}\n");
  assert.equal(Buffer.from(unpacked["assets/icon-16.png"]).toString(), "{}\r\n");
  await writeFile(path.join(root, "src/shared/example.js"), "{}\n");
  await writeFile(path.join(root, "src/shared/example.test.js"), "not runtime");
  await writeFile(path.join(root, "assets/secret.txt"), "not runtime");
  await writeFile(path.join(root, "notes.md"), "not runtime");
  const second = await packageExtension(root, true);
  assert.equal(second.hash, first.hash);
});

test("extension package verification rejects corrupt ZIPs, bad checksums and missing entry points", async t => {
  const { root, manifest } = await fixture(t);
  const { archive } = await packageExtension(root);
  await writeFile(`${archive}.sha256`, "wrong");
  await assert.rejects(packageExtension(root, true), /Incorrect SHA-256/);
  await writeFile(archive, "wrong");
  await assert.rejects(packageExtension(root, true), /ZIP differs/);
  manifest.background.service_worker = "src/background/missing.js";
  await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
  await assert.rejects(packageExtension(root), /Missing required file/);
});
