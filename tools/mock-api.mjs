// Servidor de pruebas que imita la API del tablero de facturación.
//
// No usa dependencias: solo el módulo http de Node.
//   pnpm mock-api            -> http://localhost:3000
//   PORT=4000 pnpm mock-api  -> http://localhost:4000
//
// Endpoints:
//   GET /api/tableros/factura/:numero
//   GET /api/tableros/factura-get-pde?income=...&planCode=...
//   GET /api/radicacion/get-id-rips-factura/:factura
//
// Para probar la copia local de soportes, define MOCK_PDE_PATH con una carpeta
// o un PDF. La app lo trata como ruta absoluta y copia desde ahí.
//
// ID-RIPS usa numero % 7 para variar el estado:
//   0 correcta, 1 parcial (servicios sin aplicar), 2 parcial (sin ID RIPS),
//   3 sin radicar (ninguno aplicado), 4 sin ID RIPS, 5 sin contenido,
//   6 no existe.

import http from "node:http";

const PORT = Number(process.env.PORT ?? 3000);
const MOCK_PDE_PATH = (process.env.MOCK_PDE_PATH ?? "").trim();
const EXPIRED_TOKEN = "expired";

function digitsOf(value) {
  return (value.match(/\d+/g)?.join("") ?? "").replace(/^0+/, "");
}

function buildResponse(numero) {
  const n = Number(digitsOf(numero)) || 0;
  const income = n === 782504 ? 5960745 : 5000000 + (n % 1000000);
  const contrato = n === 782504 ? "02_VCEVN_891580002" : `02_VCEVN_${891580000 + (n % 1000)}`;
  const numFac = `SJP${String(n).padStart(10, "0")}`;

  return {
    data: {
      income,
      hc: String(25288156 + (n % 100000)),
      documentType: "CC",
      incomeDate: "2026-09-07T00:53:54.297Z",
      patient: `PACIENTE DE PRUEBA ${n}`,
      dateFac: "2026-09-10T11:20:16.847Z",
      numFac,
      totFac: 1246300,
      eps: "NUEVA EMPRESA PROMOTORA DE SALUD SA - NUEVA EPS SUBSIDIADO",
      epsCode: "401-12",
      lastService: "2026-09-07T15:16:49.927Z",
      egresoDate: "2026-09-07T15:52:39.110Z",
      radStatus: "RADICADO EN LA ENTIDAD",
      radNum: 39929,
      facturBy: "LUZ DARY HURTADO",
      facEle: numFac,
      pathElec: `202609\\FACTURAS_SALUD\\SJP${n}\\RIPS`,
      contrato,
      infoXML: {
        fechaInicio: "2026-09-07 00:53",
        fechaFin: "2026-09-07 15:52",
        contrato,
        tieneContrato: true,
        codigoPrestador: "1900100031",
        modalidadPago: "Pago por evento",
        cobertura: "Plan de beneficios UPC Subsidiado",
      },
    },
  };
}

function buildPde() {
  return {
    data: MOCK_PDE_PATH ? [{ path: MOCK_PDE_PATH }] : [],
  };
}

function buildIdRips(numero) {
  const n = Number(digitsOf(numero)) || 0;
  const factura = `SJP${String(n).padStart(10, "0")}`;
  const mode = n % 7;
  if (mode === 6) {
    return { status: 404, body: { error: "Factura no encontrada (mock)" } };
  }
  if (mode === 5) {
    return {
      status: 200,
      body: { data: { arr: [], resumen: { valorFacturas: 0 } } },
    };
  }

  const services = Array.from({ length: 3 }, (_, index) => {
    let position = true;
    let idRips = `ID-${n}-${index + 1}`;
    if (mode === 1 && index > 0) position = false;
    if (mode === 2 && index > 0) idRips = "";
    if (mode === 3) position = false;
    if (mode === 4) idRips = "";
    const total = 100000 + index * 50000;
    return {
      RAD: `RAD-${n}`,
      FACTURA: factura,
      "FECHA FAC": "2026-09-10",
      HC: String(25288156 + (n % 100000)),
      PACIENTE: `PACIENTE DE PRUEBA ${n}`,
      "ID RIPS": idRips,
      CODIGO: "890201",
      "CUPS/CUM": "890201",
      DESCRIPCION: `SERVICIO DE PRUEBA ${index + 1}`,
      CANT: 1,
      VALOR: total,
      "VALOR PAC": 0,
      TOTAL: total,
      OID: `OID-${n}-${index + 1}`,
      POSITION: position,
      FACTURA_CONTENIDO: factura,
    };
  });

  return {
    status: 200,
    body: {
      data: {
        arr: services,
        resumen: {
          valorFacturas: services.reduce((sum, service) => sum + service.TOTAL, 0),
        },
      },
    },
  };
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
  });
  res.end(payload);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
    });
    res.end();
    return;
  }

  if (url.pathname === "/health") {
    send(res, 200, { ok: true });
    return;
  }

  if (req.method !== "GET") {
    send(res, 404, { error: "Ruta no encontrada", path: url.pathname });
    return;
  }

  const auth = req.headers.authorization ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    send(res, 401, { error: "Falta el token Bearer" });
    return;
  }
  if (token === EXPIRED_TOKEN) {
    send(res, 401, { error: "Token expirado (mock)" });
    return;
  }

  const facturaMatch = url.pathname.match(/^\/api\/tableros\/factura\/([^/]+)\/?$/);
  const idRipsMatch = url.pathname.match(
    /^\/api\/radicacion\/get-id-rips-factura\/([^/]+)\/?$/,
  );

  if (url.pathname === "/api/tableros/factura-get-pde") {
    console.log(
      `[mock-api] PDE income=${url.searchParams.get("income")} plan=${url.searchParams.get("planCode")}`,
    );
    send(res, 200, buildPde());
    return;
  }

  if (idRipsMatch) {
    const numero = digitsOf(decodeURIComponent(idRipsMatch[1]));
    console.log(`[mock-api] ID-RIPS ${numero || "(vacío)"}`);
    if (!numero) {
      send(res, 400, { error: "Número de factura inválido" });
      return;
    }
    const result = buildIdRips(numero);
    send(res, result.status, result.body);
    return;
  }

  if (facturaMatch) {
    const numero = digitsOf(decodeURIComponent(facturaMatch[1]));
    console.log(
      `[mock-api] GET factura ${numero || "(vacío)"} · token ${token ? "presente" : "AUSENTE"}`,
    );
    if (!numero) {
      send(res, 400, { error: "Número de factura inválido" });
      return;
    }
    send(res, 200, buildResponse(numero));
    return;
  }

  send(res, 404, { error: "Ruta no encontrada", path: url.pathname });
});

server.listen(PORT, () => {
  console.log(`[mock-api] escuchando en http://localhost:${PORT}`);
  console.log(`[mock-api] factura:  http://localhost:${PORT}/api/tableros/factura/782504`);
  console.log(`[mock-api] id-rips:  http://localhost:${PORT}/api/radicacion/get-id-rips-factura/SJP0000782504`);
  console.log(`[mock-api] usa el token «${EXPIRED_TOKEN}» para simular uno expirado.`);
  if (MOCK_PDE_PATH) {
    console.log(`[mock-api] PDE local: ${MOCK_PDE_PATH}`);
  }
});
