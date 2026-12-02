// Doublure locale de l'API OpenSea v2 (tests uniquement).
import http from "node:http";
const SP = ["Ember", "Frost", "Moss", "Storm"];
const nft = (i) => ({
  identifier: String(i),
  name: `Pocket Dragon #${i}`,
  image_url: `https://example.org/img/${i}.png`,
  display_image_url: `https://example.org/img/${i}.png`,
  opensea_url: "",
  traits: [{ trait_type: "species", value: SP[(i - 1) % 4] }, { trait_type: "Eyes", value: i % 2 ? "Gold" : "Blue" }],
});
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.headers["x-api-key"] !== "test-key") { res.writeHead(401); return res.end("{}"); }
  res.setHeader("content-type", "application/json");
  const one = url.pathname.match(/\/api\/v2\/chain\/ethereum\/contract\/0x[0-9a-fA-F]{40}\/nfts\/(\d+)$/);
  if (one) {
    const i = Number(one[1]);
    // "Get NFT" : avec rang de rarete (comme OpenSea). Jeton 1 -> rang 1424.
    return res.end(JSON.stringify({ nft: { ...nft(i), rarity: { strategy_id: "openrarity", strategy_version: "1", rank: 1425 - i } } }));
  }
  if (!/\/api\/v2\/chain\/ethereum\/contract\/0x[0-9a-fA-F]{40}\/nfts$/.test(url.pathname)) { res.writeHead(404); return res.end("{}"); }
  // Liste : SANS rang (cas le plus defavorable), pour tester le chemin "Get NFT".
  // EXTRA_IDS (tests) : numeros supplementaires lointains, ex. "612" (apres une plage brulee).
  const extra = (process.env.EXTRA_IDS || "").split(",").filter(Boolean).map(Number);
  res.end(JSON.stringify({ nfts: [...Array.from({ length: 12 }, (_, k) => nft(k + 1)), ...extra.map(nft)] }));
}).listen(4010);
