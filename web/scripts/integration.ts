/**
 * Test d'integration de bout en bout (LOCAL UNIQUEMENT, anvil + serveur Next lance).
 * Simule trois utilisateurs avec les cles PUBLIQUES de test d'anvil (jamais sur un vrai reseau).
 *
 * Prerequis : anvil lance, `forge script script/LocalSetup.s.sol ...` execute,
 *             `.env.local` local, serveur sur http://localhost:3000.
 * Usage :     npm run test:integration
 */
import { createPublicClient, createWalletClient, http, erc721Abi, parseEther, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { readFileSync } from "node:fs";
import { trocExchangeAbi } from "../src/lib/abi/TrocExchange";
import { hashOffer, offerDomain, offerToJson, offerTypes, randomSalt, declineMessage, adminMessage, type Offer, type StoredOffer } from "../src/lib/offer";

const BASE = process.env.APP_URL ?? "http://localhost:3000";
const RPC = "http://127.0.0.1:8545";
const dep = JSON.parse(readFileSync(new URL("../../contracts/deployments/local.json", import.meta.url), "utf8"));
const COLLECTION = dep.collection as Address;
const EXCHANGE = dep.exchange as Address;
const FEE = parseEther("0.001");

// Cles publiques par defaut d'anvil.
const keys = {
  admin: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  alice: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  bob: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  carol: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
} as const;
const acc = Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, privateKeyToAccount(v as Hex)])) as Record<keyof typeof keys, ReturnType<typeof privateKeyToAccount>>;
const pub = createPublicClient({ chain: foundry, transport: http(RPC) });
const wallet = (who: keyof typeof keys) => createWalletClient({ account: acc[who], chain: foundry, transport: http(RPC) });

let passed = 0;
let failed = 0;
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}\n       ${(e as Error).message}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(BASE + path, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, data: (await r.json()) as T };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function tx(who: keyof typeof keys, args: any) {
  const hash = await wallet(who).writeContract(args);
  const rc = await pub.waitForTransactionReceipt({ hash });
  assert(rc.status === "success", "transaction echouee");
  return hash;
}

const approve = (who: keyof typeof keys) => tx(who, { address: COLLECTION, abi: erc721Abi, functionName: "setApprovalForAll", args: [EXCHANGE, true], chain: foundry, account: acc[who] });
const ownerOf = (id: bigint) => pub.readContract({ address: COLLECTION, abi: erc721Abi, functionName: "ownerOf", args: [id] });

async function makeOffer(maker: keyof typeof keys, taker: keyof typeof keys, give: number[], want: number[], opts: { makerEth?: bigint; takerEth?: bigint; expiresIn?: number } = {}) {
  const now = Number((await pub.getBlock()).timestamp);
  const offer: Offer = {
    collection: COLLECTION,
    maker: acc[maker].address,
    taker: acc[taker].address,
    makerTokenIds: give.map(BigInt),
    takerTokenIds: want.map(BigInt),
    makerEth: opts.makerEth ?? 0n,
    takerEth: opts.takerEth ?? 0n,
    expiry: BigInt(Math.max(now, Math.floor(Date.now() / 1000)) + (opts.expiresIn ?? 86400)),
    nonce: await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "nonces", args: [acc[maker].address] }),
    salt: randomSalt(),
  };
  const signature = await acc[maker].signTypedData({ domain: offerDomain(foundry.id, EXCHANGE), types: offerTypes, primaryType: "Offer", message: offer });
  return { offer, signature };
}

const execute = (who: keyof typeof keys, offer: Offer, signature: Hex) =>
  tx(who, { address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, signature], value: offer.takerEth + FEE, chain: foundry, account: acc[who] });

async function main() {
  console.log(`Test d'integration : ${BASE}\n  collection ${COLLECTION}\n  echange    ${EXCHANGE}\n`);
  await approve("alice");
  await approve("bob");
  await approve("carol");

  // ---------------------------------------------------------------- API NFT
  await step("GET /api/tokens liste les NFT avec proprietaire on-chain", async () => {
    const { data } = await api<{ total: number; tokens: { id: string; owner: string }[] }>("/api/tokens?owner=" + acc.alice.address);
    assert(data.total === 6, `6 NFT attendus pour Alice, recu ${data.total}`);
    assert(data.tokens.every((t) => t.owner === acc.alice.address), "proprietaire incorrect");
  });
  await step("Recherche par numero et filtre d'attribut", async () => {
    const byNum = await api<{ tokens: { id: string }[] }>("/api/tokens?q=12");
    assert(byNum.data.tokens.some((t) => t.id === "12"), "#12 introuvable");
    const all = await api<{ tokens: { id: string; attributes: { trait_type: string; value: string }[] }[] }>("/api/tokens?limit=200");
    const forme = all.data.tokens[0].attributes.find((a) => a.trait_type === "Shape")!.value;
    const f = await api<{ tokens: { attributes: { trait_type: string; value: string }[] }[] }>(`/api/tokens?trait.Shape=${encodeURIComponent(forme)}`);
    assert(f.data.tokens.length > 0 && f.data.tokens.every((t) => t.attributes.some((a) => a.trait_type === "Shape" && a.value === forme)), "filtre d'attribut incorrect");
  });

  // ---------------------------------------------------------------- Creation
  const o1 = await makeOffer("alice", "bob", [1, 2], [7], { takerEth: parseEther("0.05") });
  const id1 = hashOffer(o1.offer);
  await step("Le hash EIP-712 calcule par le front = hashOffer du contrat", async () => {
    const onchain = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "hashOffer", args: [o1.offer] });
    assert(onchain === id1, `hash different : ${onchain} vs ${id1}`);
  });
  await step("POST /api/offers accepte une offre valide", async () => {
    const r = await api<{ offer: StoredOffer }>("/api/offers", { offer: offerToJson(o1.offer), signature: o1.signature, message: "Salut Bob" });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    assert(r.data.offer.id === id1, "identifiant inattendu");
  });
  await step("Rejet : doublon", async () => {
    const r = await api("/api/offers", { offer: offerToJson(o1.offer), signature: o1.signature });
    assert(r.status === 409, `409 attendu, recu ${r.status}`);
  });
  await step("Rejet : offre modifiee apres signature", async () => {
    const tampered = { ...offerToJson(o1.offer), takerEth: "0" };
    const r = await api<{ error: string }>("/api/offers", { offer: tampered, signature: o1.signature });
    assert(r.status === 400 && /signature/i.test(r.data.error), `400 signature attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : NFT propose non detenu par le maker", async () => {
    const bad = await makeOffer("alice", "bob", [13], [8]);
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /do not own/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : NFT demande n'appartenant pas au destinataire", async () => {
    const bad = await makeOffer("alice", "bob", [3], [13]);
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400, `400 attendu, recu ${r.status}`);
  });
  await step("Rejet : autre collection", async () => {
    const bad = await makeOffer("alice", "bob", [3], [8]);
    const j = { ...offerToJson(bad.offer), collection: EXCHANGE };
    const r = await api<{ error: string }>("/api/offers", { offer: j, signature: bad.signature });
    assert(r.status === 400 && /collection/i.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : compensation offerte sans depot suffisant", async () => {
    const bad = await makeOffer("alice", "bob", [3], [8], { makerEth: parseEther("1") });
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /deposit/i.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });

  // ---------------------------------------------------------------- Contre-offre
  const counter = await makeOffer("bob", "alice", [7], [1], { takerEth: parseEther("0.01") });
  const idCounter = hashOffer(counter.offer);
  await step("Carol ne peut pas contre-proposer une offre qui ne lui est pas adressee", async () => {
    const c = await makeOffer("carol", "alice", [13], [1]);
    const r = await api("/api/offers", { offer: offerToJson(c.offer), signature: c.signature, parentId: id1 });
    assert(r.status === 403, `403 attendu, recu ${r.status}`);
  });
  await step("Bob contre-propose : l'offre d'origine passe en contre-proposee", async () => {
    const r = await api("/api/offers", { offer: offerToJson(counter.offer), signature: counter.signature, parentId: id1 });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    const p = await api<{ offer: StoredOffer; counters: StoredOffer[] }>(`/api/offers/${id1}`);
    assert(p.data.offer.status === "countered", `statut ${p.data.offer.status}`);
    assert(p.data.counters.some((c) => c.id === idCounter), "contre-offre absente du fil");
  });

  // ---------------------------------------------------------------- Execution
  await step("Alice accepte la contre-offre on-chain : NFT et ETH echanges atomiquement", async () => {
    const bobBefore = await pub.getBalance({ address: acc.bob.address });
    await execute("alice", counter.offer, counter.signature);
    assert((await ownerOf(7n)) === acc.alice.address, "#7 doit etre a Alice");
    assert((await ownerOf(1n)) === acc.bob.address, "#1 doit etre a Bob");
    const bobAfter = await pub.getBalance({ address: acc.bob.address });
    assert(bobAfter - bobBefore === parseEther("0.01"), "Bob doit recevoir 0,01 ETH");
    const fees = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" });
    assert(fees === FEE, `commission ${fees}`);
  });
  await step("Sync : le serveur relit la chaine et passe l'offre en executee avec son tx", async () => {
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${idCounter}/sync`, {});
    assert(r.data.offer.status === "executed", `statut ${r.data.offer.status}`);
    assert(r.data.offer.txHash?.startsWith("0x"), "txHash manquant");
  });
  await step("Rejeu de la meme offre refuse par le contrat", async () => {
    let reverted = false;
    try {
      await pub.simulateContract({ account: acc.alice, address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [counter.offer, counter.signature], value: counter.offer.takerEth + FEE });
    } catch (e) {
      reverted = /OfferAlreadyFilled/.test((e as Error).message);
    }
    assert(reverted, "OfferAlreadyFilled attendu");
  });
  await step("L'offre d'origine n'est plus executable (Alice ne detient plus #1)", async () => {
    const r = await api<{ issues: string[]; offer: StoredOffer }>(`/api/offers/${id1}`);
    // Statut "contre-proposee" : la signature reste valide on-chain mais l'execution echouerait.
    let reverted = false;
    try {
      await pub.simulateContract({ account: acc.bob, address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [o1.offer, o1.signature], value: o1.offer.takerEth + FEE });
    } catch (e) {
      reverted = /NotTokenOwner/.test((e as Error).message);
    }
    assert(reverted, "NotTokenOwner attendu");
    assert(r.status === 200, "detail indisponible");
  });

  // ---------------------------------------------------------------- Refus
  const o2 = await makeOffer("carol", "bob", [13], [8]);
  const id2 = hashOffer(o2.offer);
  await api("/api/offers", { offer: offerToJson(o2.offer), signature: o2.signature });
  await step("Refus par un tiers rejete (403)", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.alice.signMessage({ message: declineMessage(id2, ts) });
    const r = await api(`/api/offers/${id2}/decline`, { signer: acc.alice.address, timestamp: ts, signature: sig });
    assert(r.status === 403, `403 attendu, recu ${r.status}`);
  });
  await step("Refus avec signature usurpee rejete (401)", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.alice.signMessage({ message: declineMessage(id2, ts) });
    const r = await api(`/api/offers/${id2}/decline`, { signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 401, `401 attendu, recu ${r.status}`);
  });
  await step("Refus par le destinataire accepte", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.bob.signMessage({ message: declineMessage(id2, ts) });
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${id2}/decline`, { signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 200 && r.data.offer.status === "declined", `recu ${r.status}`);
  });
  await step("Annulation on-chain par le maker -> statut annulee", async () => {
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelOffer", args: [o2.offer], chain: foundry, account: acc.carol });
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${id2}/sync`, {});
    assert(r.data.offer.status === "cancelled", `statut ${r.data.offer.status}`);
  });

  // ---------------------------------------------------------------- Compensation du maker
  await step("Compensation offerte par le maker via depot, puis execution", async () => {
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "deposit", value: parseEther("0.2"), chain: foundry, account: acc.carol });
    const o3 = await makeOffer("carol", "bob", [14], [9], { makerEth: parseEther("0.2") });
    const r = await api("/api/offers", { offer: offerToJson(o3.offer), signature: o3.signature });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    const bobBefore = await pub.getBalance({ address: acc.bob.address });
    const hash = await execute("bob", o3.offer, o3.signature);
    const rc = await pub.getTransactionReceipt({ hash });
    const gas = rc.gasUsed * rc.effectiveGasPrice;
    const bobAfter = await pub.getBalance({ address: acc.bob.address });
    assert(bobAfter === bobBefore + parseEther("0.2") - FEE - gas, "solde de Bob incorrect");
    assert((await ownerOf(14n)) === acc.bob.address && (await ownerOf(9n)) === acc.carol.address, "NFT non echanges");
    const d = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "deposits", args: [acc.carol.address] });
    assert(d === 0n, "depot de Carol non debite");
  });

  // ---------------------------------------------------------------- Annuler tout (nonce)
  await step("Annuler toutes les offres (nonce) invalide les offres en cours", async () => {
    const o4 = await makeOffer("alice", "carol", [3], [15]);
    const id4 = hashOffer(o4.offer);
    await api("/api/offers", { offer: offerToJson(o4.offer), signature: o4.signature });
    await tx("alice", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelAllOffers", chain: foundry, account: acc.alice });
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${id4}/sync`, {});
    assert(r.data.offer.status === "cancelled", `statut ${r.data.offer.status}`);
    const again = await api("/api/offers", { offer: offerToJson(o4.offer), signature: o4.signature });
    assert(again.status === 409 || again.status === 400, "l'ancienne signature ne doit plus etre acceptee");
  });

  // ---------------------------------------------------------------- Admin
  await step("Moderation : un non-admin ne peut pas masquer une offre", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.bob.signMessage({ message: adminMessage("hide", id1, ts) });
    const r = await api("/api/admin", { action: "hide", id: id1, signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 403, `403 attendu, recu ${r.status}`);
  });
  await step("Moderation : l'owner du contrat masque une offre", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.admin.signMessage({ message: adminMessage("hide", id1, ts) });
    const r = await api<{ offer: StoredOffer }>("/api/admin", { action: "hide", id: id1, signer: acc.admin.address, timestamp: ts, signature: sig });
    assert(r.status === 200 && r.data.offer.hidden, `recu ${r.status}`);
    const list = await api<{ offers: StoredOffer[] }>("/api/offers");
    assert(!list.data.offers.some((o) => o.id === id1), "offre masquee encore listee");
  });
  await step("Commissions versees a la tresorerie (2 echanges = 0,002 ETH)", async () => {
    const before = await pub.getBalance({ address: dep.treasury });
    await tx("bob", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "withdrawFees", chain: foundry, account: acc.bob });
    const after = await pub.getBalance({ address: dep.treasury });
    assert(after - before === 2n * FEE, `recu ${after - before}`);
  });

  // ---------------------------------------------------------------- Expiration
  await step("Expiration : apres l'echeance, statut expiree et execution refusee", async () => {
    const o5 = await makeOffer("bob", "carol", [10], [16], { expiresIn: 600 });
    const id5 = hashOffer(o5.offer);
    const r = await api("/api/offers", { offer: offerToJson(o5.offer), signature: o5.signature });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    await pub.request({ method: "evm_increaseTime" as never, params: [7200] as never });
    await pub.request({ method: "evm_mine" as never, params: [] as never });
    let reverted = false;
    try {
      await pub.simulateContract({ account: acc.carol, address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [o5.offer, o5.signature], value: FEE });
    } catch (e) {
      reverted = /OfferExpired/.test((e as Error).message);
    }
    assert(reverted, "OfferExpired attendu");
    await new Promise((r) => setTimeout(r, 5200)); // cache d'horloge serveur (5 s)
    const st = await api<{ offer: StoredOffer }>(`/api/offers/${id5}/sync`, {});
    assert(st.data.offer.status === "expired", `statut ${st.data.offer.status}`);
  });

  await step("Historique : l'echange execute apparait pour Alice", async () => {
    const r = await api<{ offers: StoredOffer[] }>(`/api/offers?address=${acc.alice.address}&status=executed`);
    assert(r.data.offers.some((o) => o.id === idCounter), "echange absent de l'historique");
  });

  await step("Limitation de debit : un flot de requetes finit en 429", async () => {
    let got429 = false;
    for (let i = 0; i < 400 && !got429; i++) {
      const r = await api("/api/offers", { offer: {}, signature: "0x" });
      got429 = r.status === 429;
    }
    assert(got429, "429 jamais atteint");
  });

  console.log(`\n${passed} reussis, ${failed} echoues`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
