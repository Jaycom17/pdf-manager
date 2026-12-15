import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  planTemplatePages,
  suggestSampleGroups,
} from "../src/lib/soporte-match.ts";

const dir = join(process.cwd(), "test-data", "soportes");

async function readPdfPages(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const doc = await getDocument({
    data: bytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  const pages = [];
  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    const items = content.items
      .filter((item) => "str" in item && item.str.trim())
      .map((item) => ({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        height: item.height || 0,
      }));
    const lines = [];
    for (const item of items) {
      const tolerance = Math.max(2, item.height * 0.35);
      const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
      if (line) line.items.push(item);
      else lines.push({ y: item.y, items: [item] });
    }
    const text = lines
      .sort((a, b) => b.y - a.y)
      .map((line) =>
        line.items
          .sort((a, b) => a.x - b.x)
          .map((item) => item.str)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean)
      .join("\n")
      .trim();
    pages.push({
      path,
      page: number,
      kind: "otro",
      text,
      head: text.slice(0, 900),
      source: null,
    });
  }
  return pages;
}

function sample(page) {
  return {
    id: `s${page.page}`,
    page: page.page,
    text: page.text,
    head: page.head,
    title: page.text.split("\n")[0] ?? `Página ${page.page}`,
    variant: 0,
  };
}

const samplePages = (await readPdfPages(join(dir, "ejemplo-organizado.pdf"))).map(sample);
const targetPages = await readPdfPages(join(dir, "SJP0000000001.pdf"));

const groups = suggestSampleGroups(samplePages);
console.log(
  "Grupos sugeridos:",
  groups.map((group) => group.map((index) => `p.${samplePages[index].page}`).join(", ")),
);

const sections = groups.map((group, groupIndex) => {
  const samples = group.map((index, variant) => ({
    ...samplePages[index],
    id: `g${groupIndex}-${variant}`,
    variant,
  }));
  return {
    id: `section-${groupIndex}`,
    name: samples[0].title,
    samples,
    rule: {
      keep: "all",
      required: true,
      exclude: [],
      preferFirstVariant: samples.length > 1,
    },
  };
});
for (const page of samplePages) {
  if (groups.some((group) => group.includes(samplePages.indexOf(page)))) continue;
  sections.push({
    id: `section-single-${page.page}`,
    name: page.title,
    samples: [{ ...page, variant: 0 }],
    rule: {
      keep: "all",
      required: true,
      exclude: [],
      preferFirstVariant: false,
    },
  });
}

const template = {
  id: "pdf-test",
  name: "Prueba con PDFs",
  description: "",
  engine: "sample",
  sections,
  unmatched: "discard",
  globalExclude: ["tramite de objecion"],
  tolerance: "balanced",
  createdAt: 0,
  updatedAt: 0,
};

const plan = planTemplatePages(targetPages, template);

console.log("\nSecciones:");
for (const section of plan.sections) {
  console.log(
    `  ${section.name}: ${section.matched} coincidencia(s), quedan ${section.kept.length}` +
      `${section.missing ? " (falta)" : ""}`,
  );
}
console.log("\nPáginas objetivo:");
for (const match of plan.matches) {
  console.log(
    `  p.${match.page.page} ${match.page.text.split("\n")[0]} -> ` +
      `${match.sectionName ?? "(sin sección)"} ${(match.score * 100).toFixed(0)}%` +
      `${match.excluded ? " [excluida]" : ""}${match.ambiguous ? " [dudosa]" : ""}`,
  );
}
console.log("\nOrden final:", plan.kept.map((page) => page.page));
console.log("Descartadas:", plan.discarded.map((page) => page.page));
console.log("Avisos:", plan.warnings);

const expected = [1, 3, 4];
const actual = plan.kept.map((page) => page.page);
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  console.error(`\nFALLO: se esperaba ${JSON.stringify(expected)} y se obtuvo ${JSON.stringify(actual)}`);
  process.exit(1);
}
console.log("\nOK: la organización coincide con el resultado esperado.");
