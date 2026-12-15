// Captura los mockups HTML a PNG usando Edge/Chrome en modo headless.
// Requiere el servidor de mockups: node tools/serve-mockups.mjs 8765
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve("docs/mockups");
const out = join(root, "captures");
const port = Number(process.argv[2] ?? 8765);
mkdirSync(out, { recursive: true });

const candidates = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];
const browser = candidates.find((path) => existsSync(path));
if (!browser) {
  console.error("No se encontró Edge ni Chrome.");
  process.exit(1);
}

const names = ["01-facturas-descargar", "02-ver-soportes", "03-id-rips"];
for (const [index, name] of names.entries()) {
  const target = join(out, `${name}.png`);
  const profile = join(root, `.edge-${process.pid}-${index}`);
  const result = spawnSync(
    browser,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--force-device-scale-factor=1",
      "--window-size=1440,900",
      "--virtual-time-budget=5000",
      `--user-data-dir=${profile}`,
      `--screenshot=${target}`,
      `http://127.0.0.1:${port}/docs/mockups/mockups.html?screen=${index + 1}`,
    ],
    { stdio: "inherit" },
  );
  if (result.status !== 0 || !existsSync(target)) {
    console.error(`Falló la captura ${name} (código ${result.status}).`);
    process.exit(1);
  }
  console.log(`${name}.png · ${(statSync(target).size / 1024).toFixed(0)} KB`);
}
