import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync, zipSync } from "fflate";
import { UI_LANGUAGES } from "../src/shared/ui-preferences.js";

const outputDir = "output/package";
const sources = {
  "src/background": /^[a-z0-9-]+\.js$/,
  "src/shared": /^[a-z0-9-]+\.js$/,
  "src/popup": /^(?:[a-z0-9-]+\.js|popup\.html|popup(?:-themes)?\.css)$/,
  assets: /^(?:icon-\d+\.png|logo(?:-sliced)?\.svg)$/
};

async function readSources(root) {
  const names = ["manifest.json", ...UI_LANGUAGES.map(({ value }) => `_locales/${value}/messages.json`)];
  for (const [directory, pattern] of Object.entries(sources)) {
    for (const name of await readdir(path.join(root, directory))) {
      if (pattern.test(name)) names.push(`${directory}/${name}`);
    }
  }

  const files = {};
  for (const name of names.sort()) {
    const file = path.join(root, name);
    assert.ok((await lstat(file)).isFile(), `Expected a regular file: ${name}`);
    const bytes = await readFile(file);
    files[name] = name.endsWith(".png") ? bytes : Buffer.from(bytes.toString("utf8").replaceAll("\r\n", "\n"));
  }
  return files;
}

function checkManifest(files) {
  const manifest = JSON.parse(files["manifest.json"]);
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+(?:\.\d+){0,3}$/);
  const required = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.side_panel.default_path.split("?")[0],
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    `_locales/${manifest.default_locale}/messages.json`,
    "src/popup/popup-bootstrap.js", "src/popup/popup-theme.js", "src/popup/popup.js",
    "src/popup/popup.css", "src/popup/popup-themes.css", "assets/logo-sliced.svg"
  ];
  for (const name of required) assert.ok(Object.hasOwn(files, name), `Missing required file: ${name}`);
  return manifest.version;
}

export async function packageExtension(root, verify = false) {
  const files = await readSources(root);
  const version = checkManifest(files);
  const name = `cookie-controller-${version}.zip`;
  const directory = path.join(root, outputDir);
  const archive = path.join(directory, name);
  // ZIP stores local calendar fields, not a UTC instant.
  const expected = zipSync(files, { level: 9, mtime: new Date(2000, 0, 1) });
  const hash = createHash("sha256").update(expected).digest("hex");
  const checksum = `${hash}  ${name}\n`;
  if (verify) {
    const actual = await readFile(archive);
    assert.ok(actual.equals(expected), "ZIP differs from the current extension sources");
    assert.equal(await readFile(`${archive}.sha256`, "utf8"), checksum, "Incorrect SHA-256 file");
    const unpacked = unzipSync(actual);
    assert.deepEqual(Object.keys(unpacked), Object.keys(files));
    for (const [file, bytes] of Object.entries(unpacked)) {
      assert.ok(files[file].equals(bytes), `ZIP entry differs: ${file}`);
    }
  } else {
    await mkdir(directory, { recursive: true });
    await writeFile(archive, expected);
    await writeFile(`${archive}.sha256`, checksum);
  }
  return { archive, hash, count: Object.keys(files).length };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const verify = args[0] === "--verify";
  assert.ok(args.length === 0 || (args.length === 1 && verify), "Usage: node scripts/package-extension.mjs [--verify]");
  const { archive, hash, count } = await packageExtension(path.resolve(import.meta.dirname, ".."), verify);
  console.log(`${verify ? "Verified" : "Built"} ${archive} (${count} files)\nSHA-256: ${hash}`);
}
