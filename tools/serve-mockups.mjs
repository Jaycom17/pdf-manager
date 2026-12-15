// Servidor estático mínimo para revisar/capturar los mockups de diseño.
// Sirve la raíz del repositorio para que también resuelvan las fuentes de public/.
// Uso: node tools/serve-mockups.mjs [puerto]
import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";

const root = resolve(".");
const port = Number(process.argv[2] ?? 8765);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

http
  .createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const target = normalize(join(root, url === "/" ? "/docs/mockups/mockups.html" : url));
    if (!target.startsWith(root) || !existsSync(target) || statSync(target).isDirectory()) {
      res.writeHead(404).end("No encontrado");
      return;
    }
    res.writeHead(200, {
      "content-type": types[extname(target)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(target).pipe(res);
  })
  .listen(port, "127.0.0.1", () =>
    console.log(`Mockups: http://127.0.0.1:${port}/docs/mockups/mockups.html`),
  );
