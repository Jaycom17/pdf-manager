# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Existing codebase answers this: Tauri 2 desktop shell (WebView2) + React 19 + TypeScript + Vite + Tailwind CSS 4, with a Rust backend for file/PDF/Excel/Office work and `pdfjs-dist` + `tesseract.js` in the frontend.

## Users

Mixed team (confirmed):
- Primary: non-technical administrative staff doing repetitive document work — invoice/glosa processing, filing responses to a health insurer, merging PDFs and Excel. They need guided, low-risk flows and no technical jargon.
- Secondary: a more technical operator (the owner/developer) who values power, speed, and batch operation.

Both use it seated at a Windows workstation, working with local folders full of PDFs and spreadsheets, often inside a repetitive daily/periodic batch.

## Product Purpose

A local Windows desktop tool that turns tedious, error-prone document chores into one-click operations: merge, split, convert, OCR, merge/filter Excel, and generate Nueva EPS (Colombia) return-response packages. It exists to remove manual repetition and copy-paste risk from back-office document work. Success = the operator finishes the task correctly, faster, without needing to understand the internals, and with visible proof of what happened.

## Positioning

Everything runs locally — files never leave the machine — while still performing high-fidelity Office conversion, per-code response generation (Resolución 2284 de 2023), and clipboard auto-replacement. A hosted web tool could not truthfully copy the local-only guarantee, the native file-system integration, or the insurer-specific domain automation.

## Operating Context

- Windows desktop app; folders of source PDFs/Excel chosen from disk or dropped onto the window.
- Domain: Colombian health-sector back office — Nueva EPS, "glosas", "devoluciones", "facturas", "ingreso", "autorizaciones/POS", response codes (DE1601, DE4401, DE5001, DE5601…), Resolución 2284 de 2023.
- Optional external tools detected at runtime: LibreOffice (max fidelity Office conversion), Microsoft Office on Windows, Pandoc as fallback.
- Outputs are saved next to the source file by default, or into a chosen folder when sources span several folders.
- Long-running operations (conversion, OCR, batch generation, API lookups) happen inline.
- Some flows depend on a remote contract API (Nueva EPS / Facturación); when it is unreachable the row is still generated and the problem is surfaced as a warning.
- Templates and presets persist between sessions.

## Capabilities and Constraints

Capabilities (all 9 modules must be preserved):
- PDF: Unir (pick pages across PDFs in exact order), Unir por carpeta (order variants by preset/regex pattern), Separar/extraer páginas, Convertir a PDF (text/code, images, Office via LibreOffice/MS Office/Pandoc/internal engine), OCR a texto (tesseract).
- Excel: Unir Excel over an output template with column mapping and key join (left/inner); Filtros + Portapapeles (unique-value buttons, copy target column, automatic clipboard replacement).
- Nueva EPS: Devoluciones (glosas + cargue template + optional invoice-PDF folder → response Excel, cargue template, warnings report); per-code templates with `{date}`/`{autorizaciones}`; list-based response codes.
- Facturación: Extraer ingreso (query the API for each invoice's ingreso number).

Constraints:
- Local-only; no uploading files.
- Windows-first (WebView2); installers unsigned by default.
- Text-PDF generator uses WinAnsi/Latin-1 — characters outside that range render as `?`.
- Must not require optional tools to be installed for a flow to complete.

Open decisions (not yet confirmed): exact real user names/roles and which modules each uses most; whether any analytics/telemetry exists (assumed none).

## Brand Commitments

- Existing name displayed: "Office Manager"; repository/product folder name: pdf-manager; logo is a blue document mark (src/components/Logo.tsx).
- Proprietary license (personal use by the holder; commercial use by third parties requires written authorization).
- No external brand guidelines, fonts, or assets were provided as binding.

## Evidence on Hand

- README.md documents every feature in Spanish and is the authoritative feature list.
- Real domain artifacts referenced: Resolución 2284 de 2023 codes, Nueva EPS response templates, invoice naming patterns such as `SJP0000123456-T.pdf` before `SJP0000123456.pdf`.
- No testimonials, customer logos, benchmarks, or marketing claims exist; none may be fabricated.

## Product Principles

1. **Never trap the operator.** Every long operation shows its state, and every failure degrades to a warning while still producing output.
2. **Guided beats documented.** A non-technical person should complete any flow from what is on screen, without reading the README.
3. **Findability first.** The task a person came to do must be obvious from the navigation, in their words, not in tool words.
4. **Proof over promises.** Always show what will happen (preview/order) and what happened (generated files, counts, warnings).
5. **Power without noise.** Advanced controls exist for the technical operator but stay out of the default path.

## Accessibility & Inclusion

No formal standard was established. Working assumption: single-user desktop on keyboard + mouse, Spanish-language UI, needs clear focus states and readable contrast. Not confirmed as a binding requirement.
