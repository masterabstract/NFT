/**
 * WALLET DE TEST (E2E uniquement, environnement de demonstration local).
 *
 * Reproduit le comportement d'une extension MetaMask vue par le site :
 * - s'annonce via EIP-6963 sous le nom "MetaMask" (rdns io.metamask), comme la vraie extension ;
 * - ne revele aucun compte avant eth_requestAccounts (demande de connexion) ;
 * - gere wallet_switchEthereumChain et emet chainChanged ;
 * - transmet signatures et transactions a anvil, qui signe pour ses comptes de test publics.
 * Les signatures EIP-712 et les transactions sont donc REELLES sur la blockchain locale.
 * Toutes les demandes sont journalisees dans window.__walletLog pour les assertions.
 */
import { test as base, expect, type Page } from "@playwright/test";
import { USERS, type User } from "./chain";

function walletScript(address: string, chainIdHex: string, rpcChainIdHex: string) {
  return `(() => {
    const RPC = "http://127.0.0.1:8545";
    const KEY = "troc-e2e-connected";
    let chainId = ${JSON.stringify(chainIdHex)};
    // Reseau reel de la chaine locale : le wallet refuse de signer s'il est sur un autre reseau.
    const RPC_CHAIN = ${JSON.stringify(rpcChainIdHex)};
    const listeners = {};
    const emit = (ev, data) => (listeners[ev] || []).forEach((f) => f(data));
    window.__walletLog = [];
    const forward = async (method, params) => {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params: params || [] }) });
      const j = await r.json();
      if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
      return j.result;
    };
    const provider = {
      isMetaMask: true,
      async request({ method, params }) {
        window.__walletLog.push({ method, params });
        switch (method) {
          case "eth_requestAccounts":
            localStorage.setItem(KEY, "1");
            emit("connect", { chainId });
            return [${JSON.stringify(address)}];
          case "eth_accounts":
            return localStorage.getItem(KEY) ? [${JSON.stringify(address)}] : [];
          case "eth_chainId":
            return chainId;
          case "net_version":
            return String(parseInt(chainId, 16));
          case "wallet_switchEthereumChain":
            chainId = params[0].chainId;
            emit("chainChanged", chainId);
            return null;
          case "wallet_addEthereumChain":
          case "wallet_watchAsset":
            return null;
          case "wallet_requestPermissions":
          case "wallet_getPermissions":
            return [{ parentCapability: "eth_accounts" }];
          case "wallet_revokePermissions":
            localStorage.removeItem(KEY);
            return null;
          default:
            if (chainId !== RPC_CHAIN && (method === "eth_sendTransaction" || method.startsWith("eth_signTypedData"))) {
              const e = new Error("Test wallet: mauvais reseau"); e.code = 4901; throw e;
            }
            return forward(method, params);
        }
      },
      on(ev, f) { (listeners[ev] ||= []).push(f); return provider; },
      removeListener(ev, f) { listeners[ev] = (listeners[ev] || []).filter((x) => x !== f); return provider; },
    };
    const info = { uuid: "0b1d7c5e-test-wallet-e2e", name: "MetaMask", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "io.metamask" };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
    // Simule l'utilisateur qui change de reseau dans son wallet.
    window.__walletSetChain = (id) => { chainId = id; emit("chainChanged", id); };
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  })();`;
}

type Fixtures = { as: (user: User, opts?: { chainIdHex?: string; rpcChainIdHex?: string }) => Promise<Page> };

export const test = base.extend<Fixtures>({
  as: async ({ browser }, provide) => {
    const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
    await provide(async (user, opts) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
      contexts.push(ctx);
      await ctx.addInitScript(walletScript(USERS[user], opts?.chainIdHex ?? "0x7a69", opts?.rpcChainIdHex ?? "0x7a69"));
      const page = await ctx.newPage();
      page.on("pageerror", (e) => console.log(`[${user}] erreur page :`, e.message));
      return page;
    });
    for (const c of contexts) await c.close();
  },
});

export { expect };

/** Connexion via le bouton du site puis le choix "MetaMask" de la fenetre RainbowKit. */
export async function connect(page: Page) {
  await page.getByRole("button", { name: "Connect", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /MetaMask/ }).first().click();
  await expect(page.getByRole("button", { name: /0x[0-9a-fA-F]{2,4}(…|\.\.\.)/ }).first()).toBeVisible();
}

/** L'utilisateur change de reseau dans son wallet (ex. "0x1" = Ethereum Mainnet). */
export async function userSwitchesWalletTo(page: Page, chainIdHex: string) {
  await page.evaluate((id) => (window as unknown as { __walletSetChain: (x: string) => void }).__walletSetChain(id), chainIdHex);
}

export async function walletLog(page: Page): Promise<{ method: string; params: unknown[] }[]> {
  return page.evaluate(() => (window as unknown as { __walletLog: { method: string; params: unknown[] }[] }).__walletLog);
}
