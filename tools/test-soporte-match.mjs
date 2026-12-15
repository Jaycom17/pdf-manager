import {
  planTemplatePages,
  soporteSimilarity,
  suggestSampleGroups,
} from "../src/lib/soporte-match.ts";

function page(page, text) {
  return {
    path: `C:/temp/factura-${page}.pdf`,
    page,
    kind: "otro",
    text,
    head: text.slice(0, 900),
    source: null,
  };
}

const autorizacionA = `AUTORIZACION DE SERVICIOS
Nueva EPS - (POS) N° Autorización: 111111
Paciente: ANA GOMEZ Documento: 11111111
Fecha: 01/01/2026 Servicio: CONSULTA ESPECIALIZADA`;

const autorizacionB = `AUTORIZACION DE SERVICIOS
Nueva EPS - (POS) N° Autorización: 222222
Paciente: LUIS PEREZ Documento: 22222222
Fecha: 02/02/2026 Servicio: CONSULTA DE CONTROL`;

const estadoNuevaEps = `ESTADO DE AFILIACION USUARIO
Nueva EPS
Consulta del estado de afiliación
Paciente: ANA GOMEZ Documento: 11111111
Fecha/Hora consulta: 01/01/2026 10:00`;

const estadoAdres = `ESTADO DE AFILIACION USUARIO
ADRES - Administradora de los Recursos del Sistema
Consulta del estado de afiliación
Paciente: ANA GOMEZ Documento: 11111111
Fecha/Hora consulta: 01/01/2026 10:05`;

const cedula = `CEDULA DE CIUDADANIA
REPUBLICA DE COLOMBIA
Nombre: ANA GOMEZ
Documento: 11111111
Fecha de nacimiento: 01/01/1990`;

const objecion = `TRAMITE DE OBJECION
Carta de objeción presentada por el usuario
Factura: SJP0000640283
Paciente: ANA GOMEZ`;

const otro = `CERTIFICADO LABORAL
La empresa certifica que ANA GOMEZ trabaja aquí desde 2020.
Cargo: Auxiliar administrativo`;

const samplePages = [
  page(1, autorizacionA),
  page(2, autorizacionB),
  page(3, estadoNuevaEps),
  page(4, estadoAdres),
  page(5, cedula),
];

const template = {
  id: "test",
  name: "Prueba",
  description: "",
  engine: "sample",
  sections: [
    {
      id: "autorizacion",
      name: "Autorización",
      samples: samplePages
        .filter((item) => item.page <= 2)
        .map((item, index) => ({
          id: `a${index}`,
          page: item.page,
          text: item.text,
          head: item.head,
          title: "Autorización",
          variant: index,
        })),
      rule: {
        keep: "all",
        required: true,
        exclude: [],
        preferFirstVariant: false,
      },
    },
    {
      id: "estado",
      name: "Estado",
      samples: samplePages
        .filter((item) => item.page === 3 || item.page === 4)
        .map((item, index) => ({
          id: `e${index}`,
          page: item.page,
          text: item.text,
          head: item.head,
          title: item.page === 3 ? "Estado Nueva EPS" : "Estado ADRES",
          variant: index,
        })),
      rule: {
        keep: "all",
        required: true,
        exclude: [],
        preferFirstVariant: true,
      },
    },
    {
      id: "cedula",
      name: "Cédula",
      samples: [
        {
          id: "c0",
          page: 5,
          text: cedula,
          head: cedula.slice(0, 900),
          title: "Cédula",
          variant: 0,
        },
      ],
      rule: {
        keep: "all",
        required: true,
        exclude: [],
        preferFirstVariant: false,
      },
    },
  ],
  unmatched: "discard",
  globalExclude: ["tramite de objecion"],
  tolerance: "balanced",
  createdAt: 0,
  updatedAt: 0,
};

const targetPages = [
  page(11, autorizacionA.replace("ANA GOMEZ", "CARLOS RUIZ")),
  page(12, estadoAdres.replace("ANA GOMEZ", "CARLOS RUIZ")),
  page(13, estadoNuevaEps.replace("ANA GOMEZ", "CARLOS RUIZ")),
  page(14, cedula.replace("ANA GOMEZ", "CARLOS RUIZ")),
  page(15, objecion),
  page(16, otro),
  page(17, autorizacionB.replace("LUIS PEREZ", "MARIA DIAZ")),
];

const plan = planTemplatePages(targetPages, template);

console.log("Similitudes:");
console.log("  autorización A vs B:", soporteSimilarity(autorizacionA, autorizacionB).toFixed(3));
console.log("  autorización vs estado:", soporteSimilarity(autorizacionA, estadoNuevaEps).toFixed(3));
console.log("  estado Nueva EPS vs ADRES:", soporteSimilarity(estadoNuevaEps, estadoAdres).toFixed(3));
console.log("  cédula vs otro:", soporteSimilarity(cedula, otro).toFixed(3));
console.log("Grupos sugeridos:", suggestSampleGroups(
  samplePages.map((item, index) => ({
    id: `s${index}`,
    page: item.page,
    text: item.text,
    head: item.head,
    title: `Página ${item.page}`,
    variant: 0,
  })),
));
console.log("\nResultado:");
for (const match of plan.matches) {
  console.log(
    `  p.${match.page.page} -> ${match.sectionName ?? "(sin sección)"} ` +
      `${(match.score * 100).toFixed(0)}% ambigua=${match.ambiguous} excluida=${match.excluded}`,
  );
}
console.log("  kept:", plan.kept.map((item) => item.page));
console.log("  unmatched:", plan.unmatched.map((item) => item.page));
console.log("  discarded:", plan.discarded.map((item) => item.page));
console.log("  warnings:", plan.warnings);
console.log("  sections:", plan.sections.map((section) => ({
  name: section.name,
  kept: section.kept.map((item) => item.page),
  matched: section.matched,
  missing: section.missing,
  variants: section.variants,
})));

// Prueba 2: conservar las páginas no reconocidas al final.
const appendPlan = planTemplatePages(targetPages, { ...template, unmatched: "append" });
console.log("\nCon unmatched=append:");
console.log("  kept:", appendPlan.kept.map((item) => item.page));
console.log("  discarded:", appendPlan.discarded.map((item) => item.page));

// Prueba 3: conservar solo la primera autorización.
const firstPlan = planTemplatePages(targetPages, {
  ...template,
  sections: template.sections.map((section) =>
    section.id === "autorizacion"
      ? { ...section, rule: { ...section.rule, keep: "first" } }
      : section,
  ),
});
console.log("\nAutorización con keep=first:");
console.log("  kept:", firstPlan.kept.map((item) => item.page));

// Prueba 4: una sección obligatoria que no aparece.
const missingPlan = planTemplatePages(targetPages, {
  ...template,
  sections: template.sections.map((section) =>
    section.id === "cedula"
      ? {
          ...section,
          samples: section.samples.map((item) => ({
            ...item,
            text: "PASAPORTE\nDocumento de viaje\nNo aplica",
          })),
          rule: { ...section.rule, required: true },
        }
      : section,
  ),
});
console.log("\nSección obligatoria faltante:");
console.log("  warnings:", missingPlan.warnings);

if (!appendPlan.kept.some((item) => item.page === 16)) {
  throw new Error("unmatched=append no conservó la página 16");
}
if (firstPlan.kept.filter((item) => item.page === 11 || item.page === 17).length !== 1) {
  throw new Error("keep=first no dejó una sola autorización");
}
if (!missingPlan.warnings.some((warning) => warning.includes("Cédula"))) {
  throw new Error("No se avisó de la sección obligatoria faltante");
}
