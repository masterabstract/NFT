import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { rpc } from "./chain";

/** Remet la blockchain locale a zero et redeploie (adresses identiques a chaque fois). */
export default async function globalSetup() {
  const chainId = parseInt(await rpc<string>("eth_chainId"), 16);
  if (chainId !== 31337) throw new Error("Les tests E2E ne tournent que sur anvil (31337).");
  await rpc("anvil_reset", []);
  execFileSync(process.execPath, [join(__dirname, "..", "scripts", "local-up.mjs")], { stdio: "inherit" });
  const r = await fetch("http://localhost:3000/api/dev/reset", { method: "POST" }).catch(() => null);
  if (r && !r.ok) throw new Error("Remise a zero du serveur refusee : le site est-il construit en mode demo locale ?");
}
