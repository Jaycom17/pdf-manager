import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "src-tauri", "target", "release", "pdf-manager.exe");
const releaseDir = join(root, "release");
const output = join(releaseDir, "Office-Manager.exe");

const build = spawnSync("pnpm", ["tauri", "build", "--no-bundle"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});

if (build.status !== 0) {
  console.error("El build falló; no se copió ningún ejecutable.");
  process.exit(build.status ?? 1);
}

if (!existsSync(target)) {
  console.error(`No se encontró el ejecutable compilado en ${target}`);
  process.exit(1);
}

mkdirSync(releaseDir, { recursive: true });
copyFileSync(target, output);

// Licencias y avisos de terceros que deben acompañar la distribución.
for (const name of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  const source = join(root, name);
  if (existsSync(source)) copyFileSync(source, join(releaseDir, name));
}

const size = statSync(output).size;
console.log(
  `Ejecutable portable listo: ${output} (${(size / 1024 / 1024).toFixed(1)} MB)`,
);
