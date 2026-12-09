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
import { hashOffer, offerDomain, offerToJson, offerTypes, randomSalt, declineMessage, adminMessage, ZERO_ADDRESS, type Offer, type StoredOffer, type WantSpec } from "../src/lib/offer";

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
type Preview = WantSpec & { root: Hex; count: number; sample: string[] };
const tok = (id: number): WantSpec => ({ kind: "token", tokenId: String(id) });
const tr = (traits: Record<string, string>): WantSpec => ({ kind: "traits", traits });

async function preview(wants: WantSpec[]) {
  const r = await api<{ wants: Preview[]; error?: string }>("/api/sets/preview", { wants });
  assert(r.status === 200, `preview ${r.status} ${r.data.error}`);
  return r.data.wants;
}

type Opts = { to?: Who; makerEth?: bigint; takerEth?: bigint; expiresIn?: number; roots?: Hex[] };
/** Offre signee : je donne `give`, je demande `wants` (racines calculees par le site, comme le fait le navigateur). */
async function makeOffer(maker: Who, give: number[], wants: WantSpec[], opts: Opts = {}) {
  const now = Number((await pub.getBlock()).timestamp);
  const roots = opts.roots ?? (wants.length ? (await preview(wants)).map((p) => p.root) : []);
  const offer: Offer = {
    collection: COLLECTION,
    maker: acc[maker].address,
    taker: opts.to ? acc[opts.to].address : ZERO_ADDRESS,
    makerTokenIds: give.map(BigInt),
    wantRoots: roots,
    makerEth: opts.makerEth ?? 0n,
    takerEth: opts.takerEth ?? 0n,
    expiry: BigInt(Math.max(now, Math.floor(Date.now() / 1000)) + (opts.expiresIn ?? 86400)),
    nonce: await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "nonces", args: [acc[maker].address] }),
    salt: randomSalt(),
  };
  const signature = await acc[maker].signTypedData({ domain: offerDomain(foundry.id, EXCHANGE), types: offerTypes, primaryType: "Offer", message: offer });
  return { offer, signature, wants };
}
type Signed = Awaited<ReturnType<typeof makeOffer>>;
const publish = (o: Signed, extra: Record<string, unknown> = {}) => api<{ offer: StoredOffer; error: string }>("/api/offers", { offer: offerToJson(o.offer), wants: o.wants, signature: o.signature, ...extra });

/** Preuves fournies par le site (/api/offers/:id/eligible) pour les dragons choisis, emplacement par emplacement. */
async function proofsFor(who: Who, id: Hex, picks: number[]): Promise<Hex[][]> {
  const r = await api<{ slots: { id: string; proof: Hex[] }[][] }>(`/api/offers/${id}/eligible?owner=${acc[who].address}`);
  return picks.map((p, k) => {
    const t = r.data.slots[k]?.find((x) => x.id === String(p));
    assert(t, `#${p} absent des candidats de ${who} pour l'emplacement ${k + 1}`);
    return t.proof;
  });
}

const execute = async (who: Who, o: Signed, picks: number[], proofs?: Hex[][]) =>
  tx(who, { address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [o.offer, o.signature, picks.map(BigInt), proofs ?? (await proofsFor(who, hashOffer(o.offer), picks))], value: o.offer.takerEth + FEE, chain: foundry, account: acc[who] });

async function reverts(who: Who, o: Signed, picks: number[], proofs: Hex[][], error: string) {
  try {
    await pub.simulateContract({ account: acc[who], address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [o.offer, o.signature, picks.map(BigInt), proofs], value: o.offer.takerEth + FEE });
  } catch (e) {
    if (new RegExp(error).test((e as Error).message)) return;
    throw new Error(`${error} attendu, recu : ${(e as Error).message.split("\n")[0]}`);
  }
  throw new Error(`${error} attendu, mais la simulation passe`);
}
const sync = (id: Hex) => api<{ offer: StoredOffer }>(`/api/offers/${id}/sync`, {});

/*
 * Collection de test (src/lib/mockArt.ts) :
 *   Species      = 16 especes, (id - 1) modulo 16 (Ember = 1, 17, 33 ; Thorn = 13, 29 ; Bloom = 8, 24 ...)
 *   Origin       = [Volcano, Glacier, Forest][id modulo 3]
 *   Outfit Color = [Water, Fire, Earth, Air][id modulo 4]
 *   Tier         = Tier 1 + (id multiple de 5) + (id multiple de 7)
 *   Alice #1..#12, Bob #13..#24, Carol #25..#36
 */
async function main() {
  console.log(`Test d'integration : ${BASE}\n  collection ${COLLECTION}\n  echange    ${EXCHANGE}\n`);
  await approve("alice");
  await approve("bob");
  await approve("carol");

  // ---------------------------------------------------------------- Traits et ensembles
  await step("GET /api/traits : 4 traits d'echange complets", async () => {
    let data: { complete: boolean; traits: { name: string; values: { value: string; count: number }[] }[] } = { complete: false, traits: [] };
    for (let i = 0; i < 30 && !data.complete; i++) {
      data = (await api<typeof data>("/api/traits")).data;
      if (!data.complete) await new Promise((r) => setTimeout(r, 1000));
    }
    assert(data.complete, "catalogue incomplet");
    assert(data.traits.map((t) => t.name).join(",") === "Species,Origin,Outfit Color,Tier", "traits : " + data.traits.map((t) => t.name).join(","));
    const sp = data.traits[0].values;
    assert(sp.length === 16 && sp.find((v) => v.value === "Ember")?.count === 3, "especes inattendues");
    const tier = data.traits[3].values.map((v) => `${v.value}=${v.count}`).join(",");
    assert(tier === "Tier 1=25,Tier 2=10,Tier 3=1", "tiers : " + tier); // 7 multiples de 5, 5 de 7, 35 est les deux
  });
  await step("Apercu : un trait, des traits combines, un dragon precis, aucun trait", async () => {
    const [ember, emberForest, n137, any, ci] = await preview([tr({ Species: "Ember" }), tr({ Species: "Ember", Origin: "Forest" }), tok(7), tr({}), tr({ species: "ember" })]);
    assert(ember.count === 3 && ember.sample.join(",") === "1,17,33", "Ember : " + ember.sample.join(","));
    assert(emberForest.count === 1 && emberForest.sample[0] === "17", "Ember + Forest = #17 seul");
    assert(n137.count === 1, "dragon precis : 1");
    assert(any.count === 36, "aucun trait : toute la collection");
    assert(ci.root === ember.root, "noms et valeurs insensibles a la casse");
  });
  await step("Apercu : rejets (trait non autorise, valeur inconnue, dragon inexistant, combinaison vide)", async () => {
    for (const [w, re] of [
      [tr({ Background: "Plum" }), /cannot be used/],
      [tr({ Species: "Unicorn" }), /No dragon has/],
      [tok(999), /does not exist/],
      [tr({ Species: "Ember", Origin: "Volcano", "Outfit Color": "Water" }), /No dragon matches/],
    ] as const) {
      const r = await api<{ error: string }>("/api/sets/preview", { wants: [w] });
      assert(r.status === 400 && re.test(r.data.error), `${JSON.stringify(w)} : ${r.status} ${r.data.error}`);
    }
  });
  await step("Preuves : le contrat confirme un dragon de l'ensemble et refuse un intrus", async () => {
    const o = await makeOffer("carol", [26], [tr({ Species: "Ember" })]);
    const id = hashOffer(o.offer);
    const r = await publish(o);
    assert(r.status === 201, `201 attendu, recu ${r.status} ${r.data.error}`);
    const [proof] = await proofsFor("bob", id, [17]);
    assert(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "isInSet", args: [o.offer.wantRoots[0], 17n, proof] }), "isInSet(#17) doit etre vrai");
    assert(!(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "isInSet", args: [o.offer.wantRoots[0], 18n, proof] })), "isInSet(#18) doit etre faux");
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelOffer", args: [o.offer], chain: foundry, account: acc.carol });
    await sync(id);
  });

  // ---------------------------------------------------------------- Creation (2 contre 1, par trait)
  // Alice donne #2 + #3 contre n'importe quel Thorn (Bob #13, Carol #29), +0,05 ETH demandes.
  const o1 = await makeOffer("alice", [2, 3], [tr({ Species: "Thorn" })], { takerEth: parseEther("0.05") });
  const id1 = hashOffer(o1.offer);
  await step("Le hash EIP-712 calcule par le front = hashOffer du contrat (tableaux)", async () => {
    const onchain = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "hashOffer", args: [o1.offer] });
    assert(onchain === id1, `hash different : ${onchain} vs ${id1}`);
  });
  await step("POST /api/offers accepte une offre 2 contre 1 par trait ; les listes de numeros ne sont pas exposees", async () => {
    const r = await publish(o1, { message: "Un Thorn svp" });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    assert(r.data.offer.id === id1, "identifiant inattendu");
    const w = r.data.offer.wants[0] as Record<string, unknown>;
    assert(w.kind === "traits" && w.count === 2 && !("tokenIds" in w), "description de la demande : " + JSON.stringify(w));
  });
  await step("Rejet : doublon", async () => {
    const r = await publish(o1);
    assert(r.status === 409, `409 attendu, recu ${r.status}`);
  });
  await step("Rejet : offre modifiee apres signature (autre ensemble demande)", async () => {
    const [ember] = await preview([tr({ Species: "Ember" })]);
    const r = await api<{ error: string }>("/api/offers", { offer: { ...offerToJson(o1.offer), wantRoots: [ember.root] }, wants: [tr({ Species: "Ember" })], signature: o1.signature });
    assert(r.status === 400 && /signature/i.test(r.data.error), `400 signature attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : description qui ne correspond pas a l'ensemble signe", async () => {
    const bad = await makeOffer("alice", [4], [tr({ Species: "Thorn" })]);
    const r = await api<{ error: string }>("/api/offers", { offer: offerToJson(bad.offer), wants: [tr({ Species: "Ember" })], signature: bad.signature });
    assert(r.status === 400 && /changed/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : racine signee qui ne vient d'aucune description (ensemble invente)", async () => {
    const bad = await makeOffer("alice", [4], [tr({ Species: "Thorn" })], { roots: [("0x" + "ab".repeat(32)) as Hex] });
    const r = await publish(bad);
    assert(r.status === 400 && /changed/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : dragon propose non detenu par l'auteur", async () => {
    const bad = await makeOffer("alice", [4, 13], [tr({ Species: "Ember" })]);
    const r = await publish(bad);
    assert(r.status === 400 && /do not own dragon #13/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : meme dragon donne deux fois", async () => {
    const bad = await makeOffer("alice", [4, 4], [tr({ Species: "Ember" })]);
    const r = await publish(bad);
    assert(r.status === 400 && /twice/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : offre vide (aucun dragon des deux cotes)", async () => {
    const bad = await makeOffer("alice", [], [], { takerEth: parseEther("0.01") });
    const r = await publish(bad);
    assert(r.status === 400 && /at least one dragon/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : plus de 10 dragons d'un cote", async () => {
    const [any] = await preview([tr({})]);
    const bad = await makeOffer("alice", [], Array.from({ length: 11 }, () => tr({})), { roots: Array(11).fill(any.root) });
    const r = await publish(bad);
    assert(r.status === 400, `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : offre adressee a quelqu'un qui n'a pas les dragons demandes", async () => {
    // Carol n'a qu'un Thorn (#29) : elle ne peut pas en donner deux.
    const bad = await makeOffer("alice", [4], [tr({ Species: "Thorn" }), tr({ Species: "Thorn" })], { to: "carol" });
    const r = await publish(bad);
    assert(r.status === 400 && /recipient does not own/.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : autre collection", async () => {
    const bad = await makeOffer("alice", [4], [tr({ Species: "Gale" })]);
    const r = await api<{ error: string }>("/api/offers", { offer: { ...offerToJson(bad.offer), collection: EXCHANGE }, wants: bad.wants, signature: bad.signature });
    assert(r.status === 400 && /collection/i.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Rejet : ETH ajoute sans depot suffisant", async () => {
    const bad = await makeOffer("alice", [4], [tr({ Species: "Gale" })], { makerEth: parseEther("1") });
    const r = await publish(bad);
    assert(r.status === 400 && /deposit/i.test(r.data.error), `400 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Tableau de bord : seuls ceux qui peuvent remplir la demande voient l'offre", async () => {
    const seen = async (who: Who) => (await api<{ offers: StoredOffer[] }>(`/api/offers?address=${acc[who].address}&role=taker&status=active`)).data.offers.some((o) => o.id === id1);
    assert(await seen("bob"), "Bob (#13 Thorn) doit la voir");
    assert(await seen("carol"), "Carol (#29 Thorn) doit la voir");
    assert(!(await seen("alice")), "Alice (auteure) ne doit pas la voir en 'a accepter'");
    assert(!(await seen("admin")), "l'admin (aucun dragon) ne doit pas la voir");
  });
  await step("Fiche d'un dragon : offres qu'il peut remplir (fits)", async () => {
    const fits = async (n: number) => (await api<{ offers: StoredOffer[] }>(`/api/offers?fits=${n}&status=active`)).data.offers.some((o) => o.id === id1);
    assert(await fits(13), "#13 (Thorn) remplit l'offre");
    assert(!(await fits(14)), "#14 (Gale) ne la remplit pas");
  });

  // ---------------------------------------------------------------- Contre-offre (1 contre 2 precis)
  // Bob repond : il donne #13 (Thorn) contre exactement #2 et #3 d'Alice, +0,01 ETH demandes.
  const counter = await makeOffer("bob", [13], [tok(2), tok(3)], { to: "alice", takerEth: parseEther("0.01") });
  const idCounter = hashOffer(counter.offer);
  await step("Contre-offre refusee pour qui ne peut pas remplir l'offre d'origine (403)", async () => {
    const c = await makeOffer("alice", [4], [tok(13)]);
    const r = await publish(c, { parentId: id1 });
    assert(r.status === 403, `403 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Bob contre-propose : l'offre d'origine passe en contre-proposee", async () => {
    const r = await publish(counter, { parentId: id1 });
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    const p = await api<{ offer: StoredOffer; counters: StoredOffer[] }>(`/api/offers/${id1}`);
    assert(p.data.offer.status === "countered", `statut ${p.data.offer.status}`);
    assert(p.data.counters.some((c) => c.id === idCounter), "contre-offre absente du fil");
  });
  await step("Candidats d'Alice : un dragon par emplacement et une repartition proposee", async () => {
    const r = await api<{ slots: { id: string }[][]; suggestion: string[] | null }>(`/api/offers/${idCounter}/eligible?owner=${acc.alice.address}`);
    assert(r.data.slots.map((s) => s.map((x) => x.id).join("|")).join(",") === "2,3", "candidats : " + JSON.stringify(r.data.slots));
    assert(r.data.suggestion?.join(",") === "2,3", "repartition : " + r.data.suggestion);
  });
  await step("Contre-offre reservee : Carol est refusee par le contrat", async () => {
    await reverts("carol", counter, [2, 3], [[], []], "TakerNotAllowed");
  });
  await step("Le contrat refuse le meme dragon dans deux emplacements", async () => {
    const p = await proofsFor("alice", idCounter, [2, 3]);
    await reverts("alice", counter, [2, 2], [p[0], p[0]], "InvalidProof|DuplicateToken");
  });
  await step("Le contrat refuse un nombre de dragons different du nombre demande", async () => {
    await reverts("alice", counter, [2], [[]], "LengthMismatch");
  });

  // ---------------------------------------------------------------- Execution
  await step("Alice accepte avec #2 + #3 : 3 dragons et l'ETH echanges atomiquement", async () => {
    const bobBefore = await pub.getBalance({ address: acc.bob.address });
    await execute("alice", counter, [2, 3]);
    assert((await ownerOf(13n)) === acc.alice.address, "#13 doit etre a Alice");
    assert((await ownerOf(2n)) === acc.bob.address && (await ownerOf(3n)) === acc.bob.address, "#2 et #3 doivent etre a Bob");
    const bobAfter = await pub.getBalance({ address: acc.bob.address });
    assert(bobAfter - bobBefore === parseEther("0.0099"), "Bob doit recevoir 0,0099 ETH (0,01 moins 1 %)");
    const fees = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" });
    assert(fees === FEE + parseEther("0.0001"), `commission ${fees} (attendu 0,001 + 1 % de 0,01)`);
  });
  await step("Sync : le serveur relit la chaine (executee, tx, dragons recus)", async () => {
    const r = await sync(idCounter);
    assert(r.data.offer.status === "executed", `statut ${r.data.offer.status}`);
    assert(r.data.offer.txHash?.startsWith("0x"), "txHash manquant");
    assert(r.data.offer.filledTokenIds?.join(",") === "2,3", `dragons recus ${r.data.offer.filledTokenIds}`);
  });
  await step("Historique on-chain : l'evenement contient les listes de dragons", async () => {
    const r = await api<{ events: { kind: string; offerHash?: string; makerTokenIds?: string[]; takerTokenIds?: string[] }[] }>("/api/history");
    const e = r.data.events.find((x) => x.kind === "executed" && x.offerHash === idCounter);
    assert(e?.makerTokenIds?.join(",") === "13" && e.takerTokenIds?.join(",") === "2,3", "evenement : " + JSON.stringify(e));
  });
  await step("Rejeu de la meme offre refuse par le contrat", async () => {
    await reverts("alice", counter, [2, 3], [[], []], "OfferAlreadyFilled");
  });
  await step("L'offre d'origine n'est plus executable (Alice ne detient plus #2 et #3)", async () => {
    await reverts("carol", o1, [29], await proofsFor("carol", id1, [29]), "NotTokenOwner");
    const d = await api<{ issues: string[] }>(`/api/offers/${id1}`);
    assert(d.data.issues.some((i) => /no longer owns dragon #2/.test(i)), "probleme non signale : " + d.data.issues.join("; "));
  });

  // ---------------------------------------------------------------- Deux dragons du meme ensemble
  // Carol donne #25 contre 2 dragons d'origine Volcano (id multiple de 3). Bob en a : 3, 15, 18, 21, 24.
  const o2 = await makeOffer("carol", [25], [tr({ Origin: "Volcano" }), tr({ Origin: "Volcano" })]);
  const id2 = hashOffer(o2.offer);
  await step("Offre 1 contre 2 (meme trait) publiee", async () => {
    const r = await publish(o2);
    assert(r.status === 201, `201 attendu, recu ${r.status} ${r.data.error}`);
  });
  await step("Le contrat refuse un dragon hors de l'ensemble, meme avec une vraie preuve d'un autre", async () => {
    const [p15, p18] = await proofsFor("bob", id2, [15, 18]);
    await reverts("bob", o2, [15, 14], [p15, p18], "InvalidProof");
  });
  await step("Le contrat refuse le meme dragon deux fois", async () => {
    const [p15] = await proofsFor("bob", id2, [15]);
    await reverts("bob", o2, [15, 15], [p15, p15], "DuplicateToken");
  });
  await step("Bob accepte avec #15 + #18 (Volcano)", async () => {
    await execute("bob", o2, [15, 18]);
    assert((await ownerOf(25n)) === acc.bob.address, "#25 doit etre a Bob");
    assert((await ownerOf(15n)) === acc.carol.address && (await ownerOf(18n)) === acc.carol.address, "#15 et #18 doivent etre a Carol");
  });

  // ---------------------------------------------------------------- Vente contre ETH, achat avec ETH
  await step("Vente : Alice donne #4 contre 0,1 ETH seulement ; Carol achete", async () => {
    const o = await makeOffer("alice", [4], [], { takerEth: parseEther("0.1") });
    const r = await publish(o);
    assert(r.status === 201, `201 attendu, recu ${r.status} ${r.data.error}`);
    const aliceBefore = await pub.getBalance({ address: acc.alice.address });
    await execute("carol", o, [], []);
    assert((await ownerOf(4n)) === acc.carol.address, "#4 doit etre a Carol");
    assert((await pub.getBalance({ address: acc.alice.address })) - aliceBefore === parseEther("0.099"), "Alice doit toucher 0,099 ETH");
  });
  await step("Achat : Carol depose 0,2 ETH et demande n'importe quel Bloom ; Bob vend #24", async () => {
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "deposit", value: parseEther("0.2"), chain: foundry, account: acc.carol });
    const o = await makeOffer("carol", [], [tr({ Species: "Bloom" })], { makerEth: parseEther("0.2") }); // Bloom : Alice #8, Bob #24
    const r = await publish(o);
    assert(r.status === 201, `201 attendu, recu ${r.status} ${r.data.error}`);
    const bobBefore = await pub.getBalance({ address: acc.bob.address });
    const hash = await execute("bob", o, [24]);
    const rc = await pub.getTransactionReceipt({ hash });
    const gas = rc.gasUsed * rc.effectiveGasPrice;
    const bobAfter = await pub.getBalance({ address: acc.bob.address });
    assert(bobAfter === bobBefore + parseEther("0.198") - FEE - gas, "solde de Bob incorrect (0,2 moins 1 %, moins 0,001)");
    assert((await ownerOf(24n)) === acc.carol.address, "#24 doit etre a Carol");
    const d = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "deposits", args: [acc.carol.address] });
    assert(d === 0n, "depot de Carol non debite");
  });

  // ---------------------------------------------------------------- Refus et annulation
  const open = await makeOffer("carol", [26], [tr({ Species: "Gale" })]); // Gale : Bob #14, Carol #30
  const idOpen = hashOffer(open.offer);
  await publish(open);
  await step("Une offre ouverte ne se refuse pas (400)", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await acc.bob.signMessage({ message: declineMessage(idOpen, ts) });
    const r = await api(`/api/offers/${idOpen}/decline`, { signer: acc.bob.address, timestamp: ts, signature: sig });
    assert(r.status === 400, `400 attendu, recu ${r.status}`);
  });
  await step("Annulation on-chain par l'auteure -> statut annulee", async () => {
    await tx("carol", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelOffer", args: [open.offer], chain: foundry, account: acc.carol });
    const r = await sync(idOpen);
    assert(r.data.offer.status === "cancelled", `statut ${r.data.offer.status}`);
  });

  const o3 = await makeOffer("carol", [27], [tok(14)], { to: "bob" });
  const id3 = hashOffer(o3.offer);
  await step("Offre adressee a Bob (dragon precis #14) publiee", async () => {
    const r = await publish(o3);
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

  // ---------------------------------------------------------------- Annuler tout (nonce)
  await step("Annuler toutes les offres (nonce) invalide les offres en cours", async () => {
    const o5 = await makeOffer("alice", [5], [tr({ Species: "Spark" })]);
    const id5 = hashOffer(o5.offer);
    await publish(o5);
    await tx("alice", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "cancelAllOffers", chain: foundry, account: acc.alice });
    const r = await sync(id5);
    assert(r.data.offer.status === "cancelled", `statut ${r.data.offer.status}`);
    const again = await publish(o5);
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
  await step("Commissions versees a la tresorerie (4 echanges)", async () => {
    const before = await pub.getBalance({ address: dep.treasury });
    await tx("bob", { address: EXCHANGE, abi: trocExchangeAbi, functionName: "withdrawFees", chain: foundry, account: acc.bob });
    const after = await pub.getBalance({ address: dep.treasury });
    // 4 x 0,001 ETH fixes + 1 % de (0,01 + 0,1 + 0,2)
    assert(after - before === 4n * FEE + parseEther("0.0031"), `recu ${after - before}`);
  });

  // ---------------------------------------------------------------- Expiration
  await step("Expiration : apres l'echeance, statut expiree et execution refusee", async () => {
    const o5 = await makeOffer("bob", [23], [tr({ Species: "Stone" })], { expiresIn: 600 }); // Stone : Alice #11, Carol #27
    const id5 = hashOffer(o5.offer);
    const r = await publish(o5);
    assert(r.status === 201, `201 attendu, recu ${r.status} ${JSON.stringify(r.data)}`);
    const proofs = await proofsFor("alice", id5, [11]);
    await pub.request({ method: "evm_increaseTime" as never, params: [7200] as never });
    await pub.request({ method: "evm_mine" as never, params: [] as never });
    await reverts("alice", o5, [11], proofs, "OfferExpired");
    await new Promise((r) => setTimeout(r, 5200)); // cache d'horloge serveur (5 s)
    const st = await sync(id5);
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
