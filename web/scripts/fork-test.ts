/**
 * TEST SUR COPIE LOCALE DE MAINNET (environnement de demonstration, rien n'est envoye sur Mainnet).
 *
 * Verifie que la collection OFFICIELLE fonctionne avec TrocExchange :
 *   1. c'est bien un ERC-721 (ERC-165) ;
 *   2. on peut lire ses proprietaires et ses metadonnees ;
 *   3. un contrat tiers (TrocExchange) peut transferer ses NFT (pas de filtre d'operateur bloquant) ;
 *   4. un vrai troc atomique par espece, avec commission de 0,001 ETH, aboutit.
 * L'espece utilisee ici est une espece DE TEST (le dragon de Bob seul), enregistree localement :
 * la vraie liste des especes depend des metadonnees, enregistrees par l'admin via la page Admin.
 * Pour l'etape 3-4, deux NFT reels sont pris a de vrais detenteurs PAR USURPATION LOCALE
 * (anvil_impersonateAccount), UNIQUEMENT dans la copie locale. Sur le vrai Mainnet, rien ne bouge.
 *
 * Prerequis : anvil --fork-url <RPC_MAINNET> --chain-id 31337, puis `npm run local:fork`.
 * Usage :     npm run test:fork
 */
import { createPublicClient, createWalletClient, encodeFunctionData, http, erc721Abi, parseEther, getAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { readFileSync } from "node:fs";
import { trocExchangeAbi } from "../src/lib/abi/TrocExchange";
import { offerDomain, offerTypes, randomSalt, ZERO_ADDRESS, type Offer } from "../src/lib/offer";
import { buildSpeciesTree } from "../src/lib/species";

const RPC = "http://127.0.0.1:8545";
const dep = JSON.parse(readFileSync(new URL("../../contracts/deployments/fork.json", import.meta.url), "utf8"));
const COLLECTION = getAddress(dep.collection);
const EXCHANGE = getAddress(dep.exchange);
const FIRST = BigInt(dep.firstTokenId ?? 1);
const SCAN = BigInt(process.env.FORK_SCAN ?? "300");
const FEE = parseEther("0.001");
// Cles PUBLIQUES de test d'anvil (comptes 1 et 2).
const alice = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const bob = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const pub = createPublicClient({ chain: foundry, transport: http(RPC), cacheTime: 0 });
const wallet = (account: typeof alice) => createWalletClient({ account, chain: foundry, transport: http(RPC) });

let failed = 0;
function check(ok: boolean, label: string, detail = "") {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${detail ? " : " + detail : ""}`);
  if (!ok) failed++;
  return ok;
}
async function rpc(method: string, params: unknown[]) {
  return pub.request({ method: method as never, params: params as never });
}

async function main() {
  const chainId = await pub.getChainId();
  if (chainId !== 31337) throw new Error("Refus : ce test ne tourne que sur une copie locale (chainId 31337).");
  console.log(`Copie locale de Mainnet, bloc ${await pub.getBlockNumber()}\n  collection ${COLLECTION}\n  echange    ${EXCHANGE}\n`);

  const supports = [{ type: "function", name: "supportsInterface", stateMutability: "view", inputs: [{ type: "bytes4" }], outputs: [{ type: "bool" }] }] as const;
  check(await pub.readContract({ address: COLLECTION, abi: supports, functionName: "supportsInterface", args: ["0x80ac58cd"] }).catch(() => false), "La collection annonce ERC-721 (ERC-165)");
  const name = await pub.readContract({ address: COLLECTION, abi: erc721Abi, functionName: "name" }).catch(() => "(sans nom)");
  console.log(`  info Nom : ${name}, premier tokenId : ${FIRST}`);

  // Proprietaires reels
  const holders = new Map<Address, bigint[]>();
  for (let id = FIRST; id < FIRST + SCAN; id++) {
    const o = await pub.readContract({ address: COLLECTION, abi: erc721Abi, functionName: "ownerOf", args: [id] }).catch(() => null);
    if (!o) continue;
    const a = getAddress(o);
    holders.set(a, [...(holders.get(a) ?? []), id]);
  }
  const list = [...holders.entries()];
  check(list.length >= 2, "Au moins deux detenteurs distincts trouves", `${list.length} detenteurs sur ${SCAN} identifiants parcourus`);
  if (list.length < 2) return;
  const uri = await pub.readContract({ address: COLLECTION, abi: erc721Abi, functionName: "tokenURI", args: [list[0][1][0]] }).catch(() => null);
  console.log(`  info tokenURI(#${list[0][1][0]}) = ${uri ?? "(indisponible)"}`);

  // Deux NFT reels passes a Alice et Bob, DANS LA COPIE LOCALE UNIQUEMENT
  const [[holderA, idsA], [holderB, idsB]] = list;
  const idA = idsA[0];
  const idB = idsB[0];
  for (const [holder, id, to] of [[holderA, idA, alice.address], [holderB, idB, bob.address]] as const) {
    await rpc("anvil_impersonateAccount", [holder]);
    await rpc("anvil_setBalance", [holder, "0x56BC75E2D63100000"]);
    const hash = (await rpc("eth_sendTransaction", [{ from: holder, to: COLLECTION, data: encodeTransferFrom(holder, to, id) }])) as Hex;
    const rc = await pub.waitForTransactionReceipt({ hash });
    await rpc("anvil_stopImpersonatingAccount", [holder]);
    if (!check(rc.status === "success", `Transfert local de #${id} vers un compte de test`)) return;
  }

  // Autorisation + offre signee + execution par le contrat d'echange
  for (const acc of [alice, bob]) {
    const h = await wallet(acc).writeContract({ address: COLLECTION, abi: erc721Abi, functionName: "setApprovalForAll", args: [EXCHANGE, true] });
    await pub.waitForTransactionReceipt({ hash: h });
  }
  // Espece de test (dans la copie locale) : contient le dragon de Bob et un autre identifiant.
  const tree = buildSpeciesTree([idB.toString(), (idB + 1n).toString()]);
  const ownerAddr = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "owner" });
  await rpc("anvil_impersonateAccount", [ownerAddr]);
  const regHash = (await rpc("eth_sendTransaction", [{ from: ownerAddr, to: EXCHANGE, data: encodeFunctionData({ abi: trocExchangeAbi, functionName: "registerSpecies", args: [[tree.root], ["Fork test species"], [2n]] }) }])) as Hex;
  await pub.waitForTransactionReceipt({ hash: regHash });
  await rpc("anvil_stopImpersonatingAccount", [ownerAddr]);
  check(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "isSpeciesRoot", args: [tree.root] }), "Espece de test enregistree dans le contrat");

  const now = (await pub.getBlock()).timestamp;
  const offer: Offer = {
    collection: COLLECTION,
    maker: alice.address,
    taker: ZERO_ADDRESS,
    makerTokenId: idA,
    speciesRoot: tree.root,
    makerEth: 0n,
    takerEth: parseEther("0.01"),
    expiry: now + 3600n,
    nonce: await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "nonces", args: [alice.address] }),
    salt: randomSalt(),
  };
  const signature = await alice.signTypedData({ domain: offerDomain(31337, EXCHANGE), types: offerTypes, primaryType: "Offer", message: offer });
  const feesBefore = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" });
  try {
    const h = await wallet(bob).writeContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, signature, idB, tree.proof(idB.toString())!], value: offer.takerEth + FEE });
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    check(rc.status === "success", "Troc atomique execute par TrocExchange avec de vrais NFT de la collection");
  } catch (e) {
    check(false, "Troc atomique execute par TrocExchange", (e as Error).message.split("\n")[0] + " (la collection bloque-t-elle les transferts par contrat ?)");
    return;
  }
  check((await pub.readContract({ address: COLLECTION, abi: erc721Abi, functionName: "ownerOf", args: [idA] })) === bob.address, `#${idA} est chez le destinataire`);
  check((await pub.readContract({ address: COLLECTION, abi: erc721Abi, functionName: "ownerOf", args: [idB] })) === alice.address, `#${idB} est chez l'auteur`);
  const feesAfter = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" });
  check(feesAfter - feesBefore === FEE, "Commission prelevee : exactement 0,001 ETH");
}

function encodeTransferFrom(from: Address, to: Address, id: bigint): Hex {
  const pad = (h: string) => h.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  return `0x23b872dd${pad(from)}${pad(to)}${pad(id.toString(16))}` as Hex;
}

main()
  .then(() => {
    console.log(failed ? `\n${failed} verification(s) en echec` : "\nToutes les verifications ont reussi.");
    process.exit(failed ? 1 : 0);
  })
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
