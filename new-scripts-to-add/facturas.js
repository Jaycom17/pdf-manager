#!/usr/bin/env node
'use strict';

/**
 * Lee facturas.txt, consulta las APIs y copia los PDFs de cada factura
 * a una subcarpeta con el nombre de la factura, junto a este script.
 *
 * Uso:
 *   facturas-abrir.cmd    (doble clic)
 *   facturas.cmd          (desde una terminal)
 *   node facturas.js
 *
 * Solo hay que editar facturas.txt: una factura por línea.
 *
 * Token: define la variable de entorno JAYCOM_TOKEN o crea token.txt junto a
 * este script (con o sin la palabra Bearer). No guardes el token en el repo.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------

const BASE = process.env.JAYCOM_BASE || 'http://192.168.8.253:3000';
const SHARE = process.env.JAYCOM_SHARE || '\\\\venus\\ANEXOS';

const SCRIPT_DIR = __dirname;
const INVOICES_FILE = path.join(SCRIPT_DIR, 'facturas.txt');
const TOKEN_FILE = path.join(SCRIPT_DIR, 'token.txt');
const OUTPUT_DIR = SCRIPT_DIR; // las subcarpetas se crean junto a este script

function normalizeToken(value) {
  return String(value || '').trim().replace(/^Bearer\s+/i, '').trim();
}

function loadToken() {
  const fromEnv = normalizeToken(process.env.JAYCOM_TOKEN);
  if (fromEnv) return { token: fromEnv, source: 'JAYCOM_TOKEN' };
  try {
    const fromFile = normalizeToken(fs.readFileSync(TOKEN_FILE, 'utf8'));
    if (fromFile) return { token: fromFile, source: 'token.txt' };
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`Aviso: no se pudo leer ${TOKEN_FILE}: ${err.message}`);
    }
  }
  return { token: '', source: null };
}

const { token: TOKEN, source: TOKEN_SOURCE } = loadToken();

const TIMEOUT_MS = 30000;
const RETRIES = 2;
const CONCURRENCY = 4;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeInvoice(input) {
  const raw = String(input).trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) throw new Error(`Factura inválida: "${input}"`);
  const number = digits.replace(/^0+/, '') || '0';
  if (number === '0') throw new Error(`Factura inválida: "${input}"`);
  return { number };
}

async function readInvoiceFile(filePath) {
  let text;
  try {
    text = await fsp.readFile(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`No se encontró ${filePath}`);
    throw new Error(`No se pudo leer ${filePath}: ${err.message}`);
  }

  const invoices = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (const line of lines) {
    const clean = line.split('#')[0].trim();
    if (!clean) continue;
    for (const token of clean.split(/[;,]+/)) {
      const trimmed = token.trim();
      if (trimmed) invoices.push(trimmed);
    }
  }

  return invoices;
}

/** Quita repetidas conservando el orden. SJP782504 y SJP0000782504 son la misma. */
function uniqueInvoices(invoices) {
  const seen = new Set();
  const result = [];

  for (const invoice of invoices) {
    const trimmed = String(invoice).trim();
    if (!trimmed) continue;

    let key;
    try {
      key = `numero:${normalizeInvoice(trimmed).number}`;
    } catch {
      key = `texto:${trimmed.toLowerCase()}`;
    }

    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }

  return result;
}

function tokenIsExpired(token) {
  try {
    const payload = token.split('.')[1];
    if (!payload) return false;
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof json.exp === 'number' && json.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

function toUnc(relativePath) {
  const clean = String(relativePath).trim().replace(/\//g, '\\').replace(/^\\+/, '');
  return path.win32.join(SHARE, clean);
}

function resolveFolder(uncPath) {
  try {
    const stat = fs.statSync(uncPath);
    if (stat.isDirectory()) return uncPath;
    return path.win32.dirname(uncPath);
  } catch {
    const ext = path.win32.extname(uncPath);
    return ext ? path.win32.dirname(uncPath) : uncPath;
  }
}

function monthFolder(date) {
  if (!date) return null;
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Carpetas candidatas cuando la API no devuelve ruta:
 *   DatosAdjuntos<mes de la factura>\paciente-<hc>\Ingreso-<income>
 */
function inferFolders(invoice) {
  if (!invoice.hc || !invoice.income) return [];

  const months = [monthFolder(invoice.dateFac), monthFolder(invoice.incomeDate)];
  const folders = [];

  for (const month of months) {
    if (!month) continue;
    const folder = path.win32.join(
      SHARE,
      `DatosAdjuntos${month}`,
      `paciente-${invoice.hc}`,
      `Ingreso-${invoice.income}`,
    );
    if (!folders.some((known) => known.toLowerCase() === folder.toLowerCase())) {
      folders.push(folder);
    }
  }

  return folders;
}

async function listPdfs(folder, recursive) {
  const found = [];

  async function walk(dir) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }

    for (const entry of entries) {
      const full = path.win32.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) await walk(full);
        continue;
      }
      if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
        found.push({ nombre: entry.name, ruta: full });
      }
    }
  }

  await walk(folder);
  return found;
}

async function collectPdfs(folders, recursive) {
  const found = [];
  const seen = new Set();

  for (const folder of folders) {
    for (const file of await listPdfs(folder, recursive)) {
      const key = file.ruta.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(file);
    }
  }

  found.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
  return found;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

async function apiGet(url) {
  let lastError;

  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      const text = await res.text();
      let body = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          throw new Error(`La API no respondió JSON (HTTP ${res.status})`);
        }
      }

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      return body;
    } catch (err) {
      lastError = err;
      // No reintentar errores 4xx.
      if (err.message.startsWith('HTTP 4')) throw err;
      if (attempt < RETRIES) await sleep(700 * (attempt + 1));
    }
  }

  throw lastError;
}

async function fetchInvoice(number) {
  const url = new URL(`/api/tableros/factura/${encodeURIComponent(number)}`, BASE);
  const body = await apiGet(url);
  const data = body?.data;

  if (!data || typeof data !== 'object') throw new Error('La API no devolvió la factura');
  if (!data.income) throw new Error('La factura no trae "income"');
  if (!data.epsCode) throw new Error('La factura no trae "epsCode"');

  return data;
}

async function fetchPdePaths(income, planCode) {
  const url = new URL('/api/tableros/factura-get-pde', BASE);
  url.searchParams.set('income', String(income));
  url.searchParams.set('planCode', String(planCode));

  const body = await apiGet(url);
  const rows = Array.isArray(body?.data) ? body.data : body?.data ? [body.data] : [];

  return rows
    .map((row) => (typeof row === 'string' ? row : row?.path))
    .filter((value) => typeof value === 'string' && value.trim() !== '');
}

// ---------------------------------------------------------------------------
// Flujo por factura
// ---------------------------------------------------------------------------

async function processInvoice(input) {
  const result = {
    pedido: String(input).trim(),
    factura: null,
    archivos: 0,
    copiados: 0,
    carpetaDestino: null,
    errores: [],
    error: null,
  };

  try {
    const { number } = normalizeInvoice(input);
    const invoice = await fetchInvoice(number);
    result.factura = invoice.numFac || result.pedido;

    const apiPaths = await fetchPdePaths(invoice.income, invoice.epsCode);
    const folders = [...new Set(apiPaths.map((rel) => resolveFolder(toUnc(rel))))];

    let files = await collectPdfs(folders, true);

    // La API 2 a veces devuelve data: []. En ese caso se infiere la carpeta.
    if (files.length === 0) {
      for (const folder of inferFolders(invoice)) {
        const alreadyKnown = folders.some(
          (known) => known.toLowerCase() === folder.toLowerCase(),
        );
        if (alreadyKnown) continue;

        const inferred = await collectPdfs([folder], true);
        if (inferred.length > 0) {
          files = inferred;
          break;
        }
      }
    }

    result.archivos = files.length;
    if (files.length === 0) return result;

    const folderName = String(result.factura).replace(/[<>:"/\\|?*]/g, '_');
    const targetDir = path.join(OUTPUT_DIR, folderName);
    result.carpetaDestino = targetDir;
    await fsp.mkdir(targetDir, { recursive: true });

    // Evita choques entre carpetas de la misma factura, pero sobrescribe
    // los archivos de ejecuciones anteriores.
    const usedNames = new Set();

    for (const file of files) {
      const parsed = path.parse(file.nombre);
      let name = file.nombre;
      let counter = 2;
      while (usedNames.has(name.toLowerCase())) {
        name = `${parsed.name} (${counter})${parsed.ext}`;
        counter += 1;
      }
      usedNames.add(name.toLowerCase());

      try {
        await fsp.copyFile(file.ruta, path.join(targetDir, name));
        result.copiados += 1;
      } catch (err) {
        result.errores.push(`${file.nombre}: ${err.message}`);
      }
    }
  } catch (err) {
    result.error = err.message || String(err);
  }

  return result;
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;

  async function run() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return results;
}

// ---------------------------------------------------------------------------
// Principal
// ---------------------------------------------------------------------------

async function main() {
  let invoices;
  try {
    invoices = uniqueInvoices(await readInvoiceFile(INVOICES_FILE));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  if (invoices.length === 0) {
    console.error(`No hay facturas en ${INVOICES_FILE}`);
    process.exitCode = 1;
    return;
  }

  if (!TOKEN) {
    console.error('Falta el token de la API.');
    console.error('Define JAYCOM_TOKEN o crea token.txt junto a este script (ver CONFIGURACION.md).');
    process.exitCode = 1;
    return;
  }

  if (tokenIsExpired(TOKEN)) {
    console.error('El token JWT está vencido. Actualízalo en token.txt o en JAYCOM_TOKEN.');
    process.exitCode = 1;
    return;
  }

  if (TOKEN_SOURCE) console.log(`Token   : ${TOKEN_SOURCE}`);

  console.log(`Facturas: ${invoices.length}`);
  console.log(`Destino : ${OUTPUT_DIR}`);
  console.log('');

  const results = await pool(invoices, CONCURRENCY, processInvoice);

  let ok = 0;
  let totalCopied = 0;
  let failed = 0;
  let copyErrors = 0;

  results.forEach((result, index) => {
    const label = `[${index + 1}/${results.length}]`.padEnd(8);

    if (result.error) {
      failed += 1;
      console.log(`${label}${result.pedido}  ERROR: ${result.error}`);
      return;
    }

    if (result.archivos === 0) {
      console.log(`${label}${result.factura}  sin PDFs`);
      return;
    }

    ok += 1;
    totalCopied += result.copiados;
    copyErrors += result.errores.length;

    console.log(
      `${label}${result.factura}  ${result.copiados}/${result.archivos} PDFs -> ${result.carpetaDestino}`,
    );
    for (const error of result.errores) {
      console.log(`${' '.repeat(8)}  ${error}`);
    }
  });

  console.log('');
  console.log(`Listo: ${ok}/${results.length} facturas, ${totalCopied} PDFs copiados.`);
  if (failed > 0) console.log(`Fallaron: ${failed} factura(s).`);
  if (copyErrors > 0) console.log(`No se pudieron copiar: ${copyErrors} archivo(s).`);

  process.exitCode = failed > 0 || copyErrors > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error(`Error inesperado: ${err?.message || err}`);
  process.exitCode = 1;
});
