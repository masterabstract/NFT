// ENVIRONNEMENT DE DEMONSTRATION LOCAL (anvil). Fonctionne sous Windows, macOS et Linux.
//
//   npm run local:up                 blockchain locale vierge + collection de TEST
//   npm run local:up -- --fork       copie locale de Mainnet (anvil --fork-url ...), collection OFFICIELLE
//
// Prerequis : `anvil` lance dans un autre terminal (voir README). Ce script :
//   1. installe Multicall3 a son adresse canonique si absent (meme chemin de lecture que Sepolia/Mainnet),
//   2. deploie les contrats (forge script),
//   3. ecrit web/.env.local et vide le stockage local des offres.
// Aucune transaction n'est envoyee ailleurs que sur http://127.0.0.1:8545.
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..");
const contracts = join(web, "..", "contracts");
const RPC = "http://127.0.0.1:8545";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
// Cle PUBLIQUE par defaut du compte 0 d'anvil : connue de tous, sans valeur, locale uniquement.
const ANVIL_KEY0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const fork = process.argv.includes("--fork");

async function rpc(method, params = []) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

function forge(args, env = {}) {
  const res = spawnSync("forge", args, { cwd: contracts, stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, ...env } });
  if (res.status !== 0) throw new Error("forge a echoue : " + args.join(" "));
}

async function main() {
  let chainId;
  try {
    chainId = parseInt(await rpc("eth_chainId"), 16);
  } catch {
    console.error("anvil ne repond pas sur " + RPC + ". Lancez d'abord `anvil` (ou la commande --fork du README) dans un autre terminal.");
    process.exit(1);
  }
  if (chainId !== 31337) {
    console.error(`Refus : chainId ${chainId}. Ce script ne s'execute que sur anvil (31337). Pour la copie de Mainnet, lancez anvil avec --chain-id 31337.`);
    process.exit(1);
  }

  forge(["build", ...(process.env.FORGE_OFFLINE ? ["--offline"] : [])]);

  const code = await rpc("eth_getCode", [MULTICALL3, "latest"]);
  if (code === "0x") {
    const art = JSON.parse(readFileSync(join(contracts, "out", "Multicall3Lite.sol", "Multicall3Lite.json"), "utf8"));
    await rpc("anvil_setCode", [MULTICALL3, art.deployedBytecode.object]);
    console.log("Multicall3 installe a l'adresse canonique (local).");
  } else {
    console.log("Multicall3 deja present (copie de Mainnet).");
  }

  if (fork) {
    forge(["script", "script/ForkSetup.s.sol", "--rpc-url", RPC, "--broadcast", "--private-key", ANVIL_KEY0]);
  } else {
    forge(["script", "script/LocalSetup.s.sol", "--rpc-url", RPC, "--broadcast", "--private-key", ANVIL_KEY0]);
  }

  const dep = JSON.parse(readFileSync(join(contracts, "deployments", fork ? "fork.json" : "local.json"), "utf8"));
  const env = [
    "# GENERE par `npm run local:up` : ENVIRONNEMENT DE DEMONSTRATION LOCAL (anvil).",
    "# Aucune transaction n'atteint un vrai reseau.",
    `NEXT_PUBLIC_APP_ENV=${fork ? "demo-fork" : "demo"}`,
    "NEXT_PUBLIC_CHAIN_ID=31337",
    `NEXT_PUBLIC_COLLECTION_ADDRESS=${dep.collection}`,
    `NEXT_PUBLIC_EXCHANGE_ADDRESS=${dep.exchange}`,
    // Copie de Mainnet : pas de nom fixe, le site lit le vrai nom de la collection sur la chaine.
    ...(fork ? [] : ["NEXT_PUBLIC_COLLECTION_NAME=Test collection"]),
    `NEXT_PUBLIC_RPC_URL=${RPC}`,
    `RPC_URL=${RPC}`,
    `EXCHANGE_DEPLOY_BLOCK=${dep.deployBlock ?? 0}`,
    `ENABLE_MOCK_METADATA=${fork ? "false" : "true"}`,
    ...(fork && dep.firstTokenId !== undefined ? [`COLLECTION_FIRST_TOKEN_ID=${dep.firstTokenId}`] : []),
    "PUBLIC_APP_URL=http://localhost:3000",
    "",
  ].join("\n");
  writeFileSync(join(web, ".env.local"), env);
  if (!fork) await registerDemoSpecies(dep.exchange);
  if (existsSync(join(web, ".data"))) rmSync(join(web, ".data"), { recursive: true, force: true });
  console.log(`\nweb/.env.local ecrit (${fork ? "copie de Mainnet" : "demo locale"}).\nCollection : ${dep.collection}\nEchange    : ${dep.exchange}\nLancez maintenant : npm run dev`);
}

/**
 * DEMO UNIQUEMENT : enregistre dans le contrat les 16 especes FICTIVES de la collection de test
 * (meme regle que src/lib/mockArt.ts : espece = (id - 1) modulo 16, ids 1..36), avec le compte 0
 * d'anvil (owner du contrat local). Les racines sont calculees comme le fait le serveur
 * (src/lib/species.ts). Le test d'integration verifie que le site les voit bien "enregistrees".
 */
async function registerDemoSpecies(exchange) {
  const { StandardMerkleTree } = await import("@openzeppelin/merkle-tree");
  const { createWalletClient, createPublicClient, http, parseAbi } = await import("viem");
  const { privateKeyToAccount } = await import("viem/accounts");
  const { foundry } = await import("viem/chains");
  const SPECIES = ["Ember", "Frost", "Moss", "Storm", "Tide", "Dune", "Ash", "Bloom", "Shade", "Spark", "Stone", "Mist", "Thorn", "Gale", "Glow", "Rust"];
  const TOTAL = 36;
  const groups = SPECIES.map(() => []);
  for (let id = 1; id <= TOTAL; id++) groups[(id - 1) % 16].push(String(id));
  const roots = groups.map((ids) => StandardMerkleTree.of(ids.map((id) => [id]), ["uint256"]).root);
  const abi = parseAbi(["function registerSpecies(bytes32[] roots, string[] labels, uint256[] tokenCounts)"]);
  const account = privateKeyToAccount(ANVIL_KEY0);
  const wallet = createWalletClient({ account, chain: foundry, transport: http(RPC) });
  const pub = createPublicClient({ chain: foundry, transport: http(RPC) });
  const hash = await wallet.writeContract({ address: exchange, abi, functionName: "registerSpecies", args: [roots, SPECIES, groups.map((g) => BigInt(g.length))] });
  await pub.waitForTransactionReceipt({ hash });
  console.log("16 especes de test enregistrees dans le contrat local.");
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
