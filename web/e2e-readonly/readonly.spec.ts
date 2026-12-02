/**
 * Mode Mainnet LECTURE SEULE : la galerie montre la collection officielle, et AUCUNE
 * signature ni transaction ne peut partir du site.
 *
 * Prerequis : site construit avec NEXT_PUBLIC_CHAIN_ID=1 et RPC_URL vers Mainnet (ou une
 * chaine locale qui se presente comme Mainnet), puis `npm run start`.
 * Usage : npm run test:e2e:readonly   (RPC_URL lu ici aussi pour recouper avec la chaine)
 */
import { createPublicClient, http, erc721Abi } from "viem";
import { mainnet } from "viem/chains";
import { test, expect, connect, walletLog } from "../e2e/wallet";
import { USERS } from "../e2e/chain";

const OFFICIAL = "0x49a102A0c04723739F601C158b5d13920aB59D4D";
const pub = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL || "http://127.0.0.1:8545"), cacheTime: 0 });

test.describe.configure({ mode: "serial" });

test("Bandeau lecture seule et navigation réduite à la galerie", async ({ as }) => {
  const page = await as("alice", { chainIdHex: "0x1" });
  await page.goto("/");
  await expect(page.getByTestId("env-banner")).toHaveAttribute("data-env", "mainnet-readonly");
  await expect(page.getByTestId("env-banner")).toContainText("view only");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link")).toHaveText(["Gallery"]);
  await expect(page.getByText("Trading is not open yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Propose a trade" })).toHaveCount(0);
});

test("La galerie affiche la collection officielle, lue sur la chaîne", async ({ page }) => {
  const status = await (await page.request.get("/api/status")).json();
  expect(status.chainId).toBe(1);
  expect(status.collection.address).toBe(OFFICIAL);
  expect(status.collection.isOfficial).toBe(true);
  expect(status.exchange.address).toBeNull();

  const supply = await pub.readContract({ address: OFFICIAL, abi: [{ type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }], functionName: "totalSupply" }).catch(() => null);
  await page.goto("/");
  const heading = page.getByRole("heading", { name: /The species/ });
  await expect(heading).toContainText(/\d+ species, \d+ dragons/);
  if (supply !== null) await expect(heading).toContainText(`${supply} dragons`);

  // Fiche d'un NFT : proprietaire recoupe on-chain, aucun bouton d'echange
  const first = (await (await page.request.get("/api/tokens?limit=1")).json()).tokens[0];
  const owner = await pub.readContract({ address: OFFICIAL, abi: erc721Abi, functionName: "ownerOf", args: [BigInt(first.id)] });
  expect(first.owner).toBe(owner);
  await page.goto(`/nft/${first.id}`);
  await expect(page.getByText("Owned by")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ask for any|Trade this dragon/ })).toHaveCount(0);

  // Recherche par numero de jeton
  await page.goto("/");
  await page.getByPlaceholder("Find a dragon by number").fill(first.id);
  await expect(page.getByRole("link", { name: new RegExp(`token ${first.id}\\b`) }).first()).toBeVisible();
});

test("Wallet connecté : ses NFT visibles, aucune signature ni transaction demandée", async ({ as }) => {
  const page = await as("alice", { chainIdHex: "0x1" });
  await page.goto("/");
  await connect(page);
  const balance = await pub.readContract({ address: OFFICIAL, abi: erc721Abi, functionName: "balanceOf", args: [USERS.alice] });
  await expect(page.getByTestId("owned-count")).toHaveText(`You own ${balance} dragon${balance === 1n ? "" : "s"}`);
  await page.getByLabel("Only my species").check();
  const forbidden = (await walletLog(page)).filter((l) => /^eth_sign|personal_sign|eth_sendTransaction/.test(l.method));
  expect(forbidden).toEqual([]);
});

test("Toutes les pages d'échange sont fermées", async ({ page }) => {
  for (const path of ["/propose", "/trades", "/admin", "/history", `/trades/0x${"ab".repeat(32)}`]) {
    await page.goto(path);
    await expect(page.getByText("Trading is not open yet", { exact: true }), path).toBeVisible();
  }
});

test("L'API refuse toute opération d'échange", async ({ page }) => {
  const create = await page.request.post("/api/offers", { data: { offer: {}, signature: "0x" } });
  expect(create.status()).toBe(503);
  const history = await page.request.get("/api/history");
  expect(history.status()).toBe(503);
  expect((await history.json()).error).toMatch(/view-only/);
  const reset = await page.request.post("/api/dev/reset");
  expect(reset.status()).toBe(404);
});

test("OpenSea : noms, images et attributs affichés depuis OpenSea, propriétaires depuis la chaîne", async ({ page }) => {
  const status = await (await page.request.get("/api/status")).json();
  test.skip(!status.opensea?.enabled, "OPENSEA_API_KEY non configurée");
  const { tokens, metaIndexed, metaTotal } = await (await page.request.get("/api/tokens?limit=200")).json();
  expect(metaIndexed).toBe(metaTotal); // tout le catalogue est charge
  for (const t of tokens) {
    expect(t.image, `image de #${t.id}`).toMatch(/^https:\/\//);
    expect(t.attributes.length, `attributs de #${t.id}`).toBeGreaterThan(0);
    expect(t.openseaUrl).toBe(`https://opensea.io/assets/ethereum/${OFFICIAL}/${t.id}`);
    const owner = await pub.readContract({ address: OFFICIAL, abi: erc721Abi, functionName: "ownerOf", args: [BigInt(t.id)] });
    expect(t.owner, `proprietaire de #${t.id} lu on-chain`).toBe(owner);
  }
  // Filtre par attribut alimente par OpenSea
  const trait = tokens[0].attributes[0];
  const filtered = await (await page.request.get(`/api/tokens?trait.${encodeURIComponent(trait.trait_type)}=${encodeURIComponent(trait.value)}`)).json();
  expect(filtered.total).toBeGreaterThan(0);
  expect(filtered.tokens.every((t: { attributes: { trait_type: string; value: string }[] }) => t.attributes.some((a) => a.trait_type === trait.trait_type && a.value === trait.value))).toBe(true);
  // Lien sur la fiche
  await page.goto(`/nft/${tokens[0].id}`);
  await expect(page.getByRole("link", { name: "View on OpenSea" })).toHaveAttribute("href", tokens[0].openseaUrl);
});

test("Espèces : lues dans le trait « species » d'OpenSea, sans aucun bouton d'échange", async ({ page }) => {
  const status = await (await page.request.get("/api/status")).json();
  test.skip(!status.opensea?.enabled, "OPENSEA_API_KEY non configurée");
  const cat = await (await page.request.get("/api/species")).json();
  expect(cat.complete).toBe(true);
  expect(cat.species.length).toBeGreaterThan(0);
  expect(cat.species.reduce((n: number, s: { count: number }) => n + s.count, 0) + cat.withoutSpecies).toBe(cat.total);
  // Aucun contrat d'echange en lecture seule : statut d'enregistrement inconnu (null), jamais "true".
  expect(cat.species.every((s: { registered: boolean | null }) => s.registered === null)).toBe(true);
  const first = (await (await page.request.get("/api/tokens?limit=1")).json()).tokens[0];
  await page.goto(`/nft/${first.id}`);
  await expect(page.getByText("Owned by")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ask for any|Trade this dragon/ })).toHaveCount(0);
});

test("Numéro affiché : rang de rareté OpenSea (#1 424) à la place du numéro de jeton", async ({ page }) => {
  const status = await (await page.request.get("/api/status")).json();
  test.skip(!status.opensea?.enabled, "OPENSEA_API_KEY non configurée");
  const { tokens } = await (await page.request.get("/api/tokens?ids=1,2")).json();
  const t = tokens.find((x: { id: string }) => x.id === "1");
  expect(t.rank).toBeGreaterThan(0);
  const label = "#" + String(t.rank).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
  await page.goto("/nft/1");
  await expect(page.locator("p.token-number").first()).toHaveText(label);
  await expect(page.getByText(`OpenSea rarity rank ${t.rank}`)).toBeVisible();
  // Recherche par ce numero
  await page.goto("/");
  await page.getByPlaceholder("Find a dragon by number").fill(String(t.rank));
  await expect(page.getByRole("link", { name: new RegExp(`token 1\\b`) }).first()).toBeVisible();
});
