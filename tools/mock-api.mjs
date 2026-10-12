// Servidor de pruebas que imita la API del tablero de facturación.
//
// No usa dependencias: solo el módulo http de Node.
//   pnpm mock-api            -> http://localhost:3000
//   PORT=4000 pnpm mock-api  -> http://localhost:4000
//
// Endpoint: GET /api/tableros/factura/:numero
// Responde con la misma forma que la API real ({ data: { income, infoXML, ... } }).

import http from "node:http";

const PORT = Number(process.env.PORT ?? 3000);

// Token especial para probar el manejo de token expirado.
const EXPIRED_TOKEN = "expired";

function digitsOf(value) {
  return (value.match(/\d+/g)?.join("") ?? "").replace(/^0+/, "");
}

function buildResponse(numero) {
  const n = Number(digitsOf(numero)) || 0;
  // El caso del ejemplo real, para comparar contra la API de verdad.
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
  const match = url.pathname.match(/^\/api\/tableros\/factura\/([^/]+)\/?$/);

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

  if (req.method !== "GET" || !match) {
    send(res, 404, { error: "Ruta no encontrada", path: url.pathname });
    return;
  }

  const numero = digitsOf(decodeURIComponent(match[1]));
  const auth = req.headers.authorization ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  console.log(`[mock-api] GET factura ${numero || "(vacío)"} · token ${token ? "presente" : "AUSENTE"}`);

  if (!token) {
    send(res, 401, { error: "Falta el token Bearer" });
    return;
  }
  if (token === EXPIRED_TOKEN) {
    send(res, 401, { error: "Token expirado (mock)" });
    return;
  }
  if (!numero) {
    send(res, 400, { error: "Número de factura inválido" });
    return;
  }

  send(res, 200, buildResponse(numero));
});

server.listen(PORT, () => {
  console.log(`[mock-api] escuchando en http://localhost:${PORT}`);
  console.log(`[mock-api] prueba: http://localhost:${PORT}/api/tableros/factura/782504`);
  console.log(`[mock-api] usa el token «${EXPIRED_TOKEN}» para simular uno expirado.`);
});
