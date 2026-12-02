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
import { hashOffer, offerDomain, offerToJson, offerTypes, randomSalt, declineMessage, adminMessage, ZERO_ADDRESS, type Offer, type StoredOffer } from "../src/lib/offer";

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

type Who = keyof typeof keys;
type Sp = { label: string; root: Hex; count: number; registered: boolean | null; owned?: boolean };
let SPECIES: Record<string, Sp> = {};

async function makeOffer(maker: Who, give: number, species: string, opts: { to?: Who; makerEth?: bigint; takerEth?: bigint; expiresIn?: number; root?: Hex } = {}) {
  const now = Number((await pub.getBlock()).timestamp);
  const offer: Offer = {
    collection: COLLECTION,
    maker: acc[maker].address,
    taker: opts.to ? acc[opts.to].address : ZERO_ADDRESS,
    makerTokenId: BigInt(give),
    speciesRoot: opts.root ?? SPECIES[species].root,
    makerEth: opts.makerEth ?? 0n,
    takerEth: opts.takerEth ?? 0n,
    expiry: BigInt(Math.max(now, Math.floor(Date.now() / 1000)) + (opts.expiresIn ?? 86400)),
    nonce: await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "nonces", args: [acc[maker].address] }),
    salt: randomSalt(),
  };
  const signature = await acc[maker].signTypedData({ domain: offerDomain(foundry.id, EXCHANGE), types: offerTypes, primaryType: "Offer", message: offer });
  return { offer, signature };
}

/** Preuve fournie par le site (/api/species/eligible) pour un dragon du wallet. */
async function proofFor(who: Who, root: Hex, tokenId: number): Promise<Hex[]> {
  const r = await api<{ tokens: { id: string; proof: Hex[] }[] }>(`/api/species/eligible?root=${root}&owner=${acc[who].address}`);
  const t = r.data.tokens.find((x) => x.id === String(tokenId));
  assert(t, `#${tokenId} absent des dragons eligibles de ${who}`);
  return t.proof;
}

const execute = async (who: Who, offer: Offer, signature: Hex, tokenId: number, proof?: Hex[]) =>
  tx(who, { address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, signature, BigInt(tokenId), proof ?? (await proofFor(who, offer.speciesRoot, tokenId))], value: offer.takerEth + FEE, chain: foundry, account: acc[who] });

async function reverts(who: Who, offer: Offer, signature: Hex, tokenId: number, proof: Hex[], error: string) {
  try {
    await pub.simulateContract({ account: acc[who], address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, signature, BigInt(tokenId), proof], value: offer.takerEth + FEE });
  } catch (e) {
    if (new RegExp(error).test((e as Error).message)) return;
    throw new Error(`${error} attendu, recu : ${(e as Error).message.split("\n")[0]}`);
  }
  throw new Error(`${error} attendu, mais la simulation passe`);
}

/*
 * Collection de test : espece = (id - 1) modulo 16.
 *   Alice #1..#12  : Ember Frost Moss Storm Tide Dune Ash Bloom Shade Spark Stone Mist
 *   Bob   #13..#24 : Thorn Gale Glow Rust Ember Frost Moss Storm Tide Dune Ash Bloom
 *   Carol #25..#36 : Shade Spark Stone Mist Thorn Gale Glow Rust Ember Frost Moss Storm
 */
async function main() {
  console.log(`Test d'integration : ${BASE}\n  collection ${COLLECTION}\n  echange    ${EXCHANGE}\n`);
  await approve("alice");
  await approve("bob");
  await approve("carol");

  // ---------------------------------------------------------------- Especes
  await step("GET /api/species : 16 especes completes, toutes enregistrees dans le contrat", async () => {
    let data: { complete: boolean; species: Sp[] } = { complete: false, species: [] };
    for (let i = 0; i < 30 && !data.complete; i++) {
      data = (await api<typeof data>("/api/species")).data;
      if (!data.complete) await new Promise((r) => setTimeout(r, 1000));
    }
    assert(data.complete, "catalogue incomplet");
    assert(data.species.length === 16, `16 especes attendues, recu ${data.species.length}`);
    SPECIES = Object.fromEntries(data.species.map((s) => [s.label, s]));
    assert(SPECIES.Ember.count === 3 && SPECIES.Thorn.count === 2, "effectifs inattendus");
    // Les racines calculees par le site = celles enregistrees par local-up (meme construction).
    assert(data.species.every((s) => s.registered === true), "racine non enregistree : " + data.species.filter((s) => !s.registered).map((s) => s.label).join(","));
  });
  await step("GET /api/species?owner : especes possedees par le wallet", async () => {
    const r = await api<{ species: Sp[] }>("/api/species?owner=" + acc.bob.address);
    const owned = r.data.species.filter((s) => s.owned).map((s) => s.label).sort();
    assert(owned.length === 12 && owned.includes("Thorn") && !owned.includes("Shade"), "especes de Bob : " + owned.join(","));
    const thorn = (r.data.species as (Sp & { mine?: { id: string }[] })[]).find((x) => x.label === "Thorn");
    assert(thorn?.mine?.length === 1 && thorn.mine[0].id === "13", "dragons de Bob regroupes par espece : Thorn = #13");
  });
  await step("GET /api/tokens liste les NFT avec proprietaire on-chain", async () => {
    const { data } = await api<{ total: number; tokens: { id: string; owner: string }[] }>("/api/tokens?owner=" + acc.alice.address);
    assert(data.total === 12, `12 NFT attendus pour Alice, recu ${data.total}`);
    assert(data.tokens.every((t) => t.owner === acc.alice.address), "proprietaire incorrect");
  });
  await step("Recherche par numero et filtre par espece", async () => {
    const byNum = await api<{ tokens: { id: string }[] }>("/api/tokens?q=12");
    assert(byNum.data.tokens.some((t) => t.id === "12"), "#12 introuvable");
    const f = await api<{ tokens: { id: string }[] }>("/api/tokens?trait.Species=Ember");
    assert(f.data.tokens.map((t) => t.id).sort().join(",") === "1,17,33", "Ember : " + f.data.tokens.map((t) => t.id).join(","));
  });
  await step("Preuves : le contrat confirme chaque dragon eligible, et refuse un intrus", async () => {
    const r = await api<{ tokens: { id: string; proof: Hex[] }[] }>(`/api/species/eligible?root=${SPECIES.Ember.root}&owner=${acc.bob.address}`);
    assert(r.data.tokens.length === 1 && r.data.tokens[0].id === "17", "Bob doit avoir #17 Ember");
    const ok = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "isInSpecies", args: [SPECIES.Ember.root, 17n, r.data.tokens[0].proof] });
    assert(ok, "isInSpecies(#17) doit etre vrai");
    const bad = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "isInSpecies", args: [SPECIES.Ember.root, 18n, r.data.tokens[0].proof] });
    assert(!bad, "isInSpecies(#18 Frost) doit etre faux");
  });

  // ---------------------------------------------------------------- Creation
  // Alice donne #2 (Frost) contre n'importe quel Thorn (Bob #13, Carol #29), +0,05 ETH demandes.
  const o1 = await makeOffer("alice", 2, "Thorn", { takerEth: parseEther("0.05") });
  const id1 = hashOffer(o1.offer);
  await step("Le hash EIP-712 calcule par le front = hashOffer du contrat", async () => {
    const onchain = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "hashOffer", args: [o1.offer] });
    assert(onchain === id1, `hash different : ${onchain} vs ${id1}`);
  });
  await step("POST /api/offers accepte une offre ouverte par espece", async () => {
    const r = await api<{ offer: StoredOffer }>("/api/offers", { offer: offerToJson(o1.offer), signature: o1.signature, message: "Un Thorn svp" });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    assert(r.data.offer.id === id1, "identifiant inattendu");
    assert(r.data.offer.speciesLabel === "Thorn" && r.data.offer.makerSpecies === "Frost", "especes non renseignees");
  });
  await step("Rejet : doublon", async () => {
    const r = await api("/api/offers", { offer: offerToJson(o1.offer), signature: o1.signature });
    assert(r.status === 409, `409 attendu, recu ${r.status}`);
  });
  await step("Rejet : offre modifiee apres signature (autre espece)", async () => {
    const tampered = { ...offerToJson(o1.offer), speciesRoot: SPECIES.Ember.root };
    const r = await api<{ error: string }>("/api/offers", { offer: tampered, signature: o1.signature });
    assert(r.status === 400 && /signature/i.test(r.data.error), `400 signature attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : dragon propose non detenu par l'auteur", async () => {
    const bad = await makeOffer("alice", 13, "Ember");
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /do not own/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : espece inconnue", async () => {
    const bad = await makeOffer("alice", 3, "Ember", { root: ("0x" + "ab".repeat(32)) as Hex });
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /Unknown species/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : offre adressee a quelqu'un qui n'a pas l'espece", async () => {
    const bad = await makeOffer("alice", 3, "Tide", { to: "carol" }); // Tide : #5 (Alice), #21 (Bob)
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /does not own any Tide/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : autre collection", async () => {
    const bad = await makeOffer("alice", 3, "Gale");
    const j = { ...offerToJson(bad.offer), collection: EXCHANGE };
    const r = await api<{ error: string }>("/api/offers", { offer: j, signature: bad.signature });
    assert(r.status === 400 && /collection/i.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : ETH ajoute sans depot suffisant", async () => {
    const bad = await makeOffer("alice", 3, "Gale", { makerEth: parseEther("1") });
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /deposit/i.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Tableau de bord : tous les detenteurs de l'espece voient l'offre, pas les autres", async () => {
    const seen = async (who: Who) => (await api<{ offers: StoredOffer[] }>(`/api/offers?address=${acc[who].address}&role=taker&status=active`)).data.offers.some((o) => o.id === id1);
    assert(await seen("bob"), "Bob (#13 Thorn) doit la voir");
    assert(await seen("carol"), "Carol (#29 Thorn) doit la voir");
    assert(!(await seen("alice")), "Alice (auteure) ne doit pas la voir en 'a accepter'");
    assert(!(await seen("admin")), "l'admin (aucun dragon) ne doit pas la voir");
  });

  // ---------------------------------------------------------------- Contre-offre
  // Bob repond : il donne #13 (Thorn) contre n'importe quel Frost d'Alice, +0,01 ETH demandes.
  const counter = await makeOffer("bob", 13, "Frost", { to: "alice", takerEth: parseEther("0.01") });
  const idCounter = hashOffer(counter.offer);
  await step("Contre-offre refusee pour qui n'a pas l'espece demandee (403)", async () => {
    const c = await makeOffer("alice", 4, "Frost"); // signe par Alice (auteure) : sans Thorn
    const r = await api("/api/offers", { offer: offerToJson({ ...c.offer }), signature: c.signature, parentId: id1 });
    assert(r.status === 403, `403 attendu, recu ${r.status}`);
  });
  await step("Bob contre-propose : l'offre d'origine passe en contre-proposee", async () => {
    const r = await api("/api/offers", { offer: offerToJson(counter.offer), signature: counter.signature, parentId: id1 });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    const p = await api<{ offer: StoredOffer; counters: StoredOffer[] }>(`/api/offers/${id1}`);
    assert(p.data.offer.status === "countered", `statut ${p.data.offer.status}`);
    assert(p.data.counters.some((c) => c.id === idCounter), "contre-offre absente du fil");
  });
  await step("Contre-offre reservee : Carol (qui a un Frost #34) est refusee par le contrat", async () => {
    await reverts("carol", counter.offer, counter.signature, 34, await proofFor("carol", SPECIES.Frost.root, 34), "TakerNotAllowed");
  });

  // ---------------------------------------------------------------- Execution
  await step("Alice accepte avec #2 (Frost) : dragons et ETH echanges atomiquement", async () => {
    const bobBefore = await pub.getBalance({ address: acc.bob.address });
    await execute("alice", counter.offer, counter.signature, 2);
    assert((await ownerOf(13n)) === acc.alice.address, "#13 doit etre a Alice");
    assert((await ownerOf(2n)) === acc.bob.address, "#2 doit etre a Bob");
    const bobAfter = await pub.getBalance({ address: acc.bob.address });
    assert(bobAfter - bobBefore === parseEther("0.0099"), "Bob doit recevoir 0,0099 ETH (0,01 moins 1 %)");
    const fees = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" });
    assert(fees === FEE + parseEther("0.0001"), `commission ${fees} (attendu 0,001 + 1 % de 0,01)`);
  });
  await step("Sync : le serveur relit la chaine (executee, tx, dragon recu)", async () => {
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${idCounter}/sync`, {});
    assert(r.data.offer.status === "executed", `statut ${r.data.offer.status}`);
    assert(r.data.offer.txHash?.startsWith("0x"), "txHash manquant");
    assert(r.data.offer.filledTokenId === "2", `dragon recu ${r.data.offer.filledTokenId}`);
  });
  await step("Rejeu de la meme offre refuse par le contrat", async () => {
    await reverts("alice", counter.offer, counter.signature, 18, [], "OfferAlreadyFilled");
  });
  await step("L'offre d'origine n'est plus executable (Alice ne detient plus #2)", async () => {
    await reverts("carol", o1.offer, o1.signature, 29, await proofFor("carol", SPECIES.Thorn.root, 29), "NotTokenOwner");
  });

  // ---------------------------------------------------------------- Espece verifiee on-chain
  // Carol donne #25 (Shade) contre n'importe quel Gale (Bob #14, Carol #30).
  const o2 = await makeOffer("carol", 25, "Gale");
  const id2 = hashOffer(o2.offer);
  await api("/api/offers", { offer: offerToJson(o2.offer), signature: o2.signature });
  await step("Le contrat refuse un dragon d'une autre espece, meme avec une vraie preuve", async () => {
    await reverts("bob", o2.offer, o2.signature, 17, await proofFor("bob", SPECIES.Ember.root, 17), "InvalidSpeciesProof");
  });
  await step("Le contrat refuse une preuve valide pour un autre dragon", async () => {
    await reverts("bob", o2.offer, o2.signature, 15, await proofFor("bob", SPECIES.Gale.root, 14), "InvalidSpeciesProof");
  });
  await step("Une offre ouverte ne se refuse pas (400)", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.bob.signMessage({ message: declineMessage(id2, ts) });
    const r = await api(`/api/offers/${id2}/decline`, { signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 400, `400 attendu, recu ${r.status}`);
  });
  await step("Annulation on-chain par l'auteure -> statut annulee", async () => {
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelOffer", args: [o2.offer], chain: foundry, account: acc.carol });
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${id2}/sync`, {});
    assert(r.data.offer.status === "cancelled", `statut ${r.data.offer.status}`);
  });

  // ---------------------------------------------------------------- Refus (offre adressee)
  const o3 = await makeOffer("carol", 26, "Gale", { to: "bob" });
  const id3 = hashOffer(o3.offer);
  await step("Offre adressee a Bob publiee", async () => {
    const r = await api("/api/offers", { offer: offerToJson(o3.offer), signature: o3.signature });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
  });
  await step("Refus par un tiers rejete (403)", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.alice.signMessage({ message: declineMessage(id3, ts) });
    const r = await api(`/api/offers/${id3}/decline`, { signer: acc.alice.address, timestamp: ts, signature: sig });
    assert(r.status === 403, `403 attendu, recu ${r.status}`);
  });
  await step("Refus avec signature usurpee rejete (401)", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.alice.signMessage({ message: declineMessage(id3, ts) });
    const r = await api(`/api/offers/${id3}/decline`, { signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 401, `401 attendu, recu ${r.status}`);
  });
  await step("Refus par le destinataire accepte", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.bob.signMessage({ message: declineMessage(id3, ts) });
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${id3}/decline`, { signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 200 && r.data.offer.status === "declined", `recu ${r.status}`);
  });

  // ---------------------------------------------------------------- ETH ajoute par l'auteure
  await step("ETH ajoute par l'auteure via depot, puis execution par un detenteur de l'espece", async () => {
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "deposit", value: parseEther("0.2"), chain: foundry, account: acc.carol });
    const o4 = await makeOffer("carol", 27, "Glow", { makerEth: parseEther("0.2") }); // Glow : Bob #15, Carol #31
    const r = await api("/api/offers", { offer: offerToJson(o4.offer), signature: o4.signature });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    const bobBefore = await pub.getBalance({ address: acc.bob.address });
    const hash = await execute("bob", o4.offer, o4.signature, 15);
    const rc = await pub.getTransactionReceipt({ hash });
    const gas = rc.gasUsed * rc.effectiveGasPrice;
    const bobAfter = await pub.getBalance({ address: acc.bob.address });
    assert(bobAfter === bobBefore + parseEther("0.198") - FEE - gas, "solde de Bob incorrect (0,2 moins 1 %, moins 0,001)");
    assert((await ownerOf(27n)) === acc.bob.address && (await ownerOf(15n)) === acc.carol.address, "dragons non echanges");
    const d = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "deposits", args: [acc.carol.address] });
    assert(d === 0n, "depot de Carol non debite");
  });

  // ---------------------------------------------------------------- Retrait d'une espece
  const o6 = await makeOffer("alice", 3, "Rust"); // Rust : Bob #16, Carol #32
  const id6 = hashOffer(o6.offer);
  await api("/api/offers", { offer: offerToJson(o6.offer), signature: o6.signature });
  await step("Retrait d'une espece par l'admin : l'offre devient inexecutable", async () => {
    await tx("admin", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "revokeSpecies", args: [SPECIES.Rust.root], chain: foundry, account: acc.admin });
    await reverts("bob", o6.offer, o6.signature, 16, await proofFor("bob", SPECIES.Rust.root, 16), "UnknownSpecies");
    const d = await api<{ issues: string[] }>(`/api/offers/${id6}`);
    assert(d.data.issues.some((i) => /removed/.test(i)), "probleme non signale : " + d.data.issues.join("; "));
    const sp = await api<{ species: Sp[] }>("/api/species");
    assert(sp.data.species.find((s) => s.label === "Rust")?.registered === false, "Rust doit apparaitre non enregistree");
  });
  await step("Rejet : nouvelle offre demandant une espece retiree", async () => {
    const bad = await makeOffer("alice", 4, "Rust");
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), signature: bad.signature });
    assert(r.status === 400 && /not open/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });

  // ---------------------------------------------------------------- Annuler tout (nonce)
  await step("Annuler toutes les offres (nonce) invalide les offres en cours", async () => {
    const o5 = await makeOffer("alice", 5, "Spark");
    const id5 = hashOffer(o5.offer);
    await api("/api/offers", { offer: offerToJson(o5.offer), signature: o5.signature });
    await tx("alice", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelAllOffers", chain: foundry, account: acc.alice });
    const r = await api<{ offer: StoredOffer }>(`/api/offers/${id5}/sync`, {});
    assert(r.data.offer.status === "cancelled", `statut ${r.data.offer.status}`);
    const again = await api("/api/offers", { offer: offerToJson(o5.offer), signature: o5.signature });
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
    // 2 echanges : 2 x 0,001 ETH fixes + 1 % de 0,01 + 1 % de 0,2
    assert(after - before === 2n * FEE + parseEther("0.0001") + parseEther("0.002"), `recu ${after - before}`);
  });

  // ---------------------------------------------------------------- Expiration
  await step("Expiration : apres l'echeance, statut expiree et execution refusee", async () => {
    const o5 = await makeOffer("bob", 24, "Stone", { expiresIn: 600 }); // Stone : Alice #11, Carol #27 (Bob l'a eu)
    const id5 = hashOffer(o5.offer);
    const r = await api("/api/offers", { offer: offerToJson(o5.offer), signature: o5.signature });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    await pub.request({ method: "evm_increaseTime" as never, params: [7200] as never });
    await pub.request({ method: "evm_mine" as never, params: [] as never });
    let reverted = false;
    try {
      await pub.simulateContract({ account: acc.alice, address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [o5.offer, o5.signature, 11n, await proofFor("alice", SPECIES.Stone.root, 11)], value: FEE });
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
