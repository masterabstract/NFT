// TESTS UNIQUEMENT : proxy RPC qui refuse au hasard 25 % des requetes (HTTP 429), comme un RPC
// gratuit sature. Sert a verifier qu'une erreur du RPC ne fait jamais disparaitre un NFT.
import http from "node:http";
const TARGET = process.env.TARGET || "http://127.0.0.1:8545";
const RATE = Number(process.env.FAIL_RATE || 0.25);
let failed = 0;
http.createServer(async (req, res) => {
  const body = await new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)); });
  if (Math.random() < RATE) { failed++; res.writeHead(429, { "content-type": "application/json" }); return res.end('{"error":"rate limited"}'); }
  const r = await fetch(TARGET, { method: "POST", headers: { "content-type": "application/json" }, body });
  res.writeHead(r.status, { "content-type": "application/json" }); res.end(await r.text());
}).listen(Number(process.env.PORT || 8546), () => console.log("flaky RPC on", process.env.PORT || 8546));
process.on("SIGTERM", () => { console.log("failed:", failed); process.exit(0); });
