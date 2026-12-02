/**
 * Une serie de scenarios reels dans le navigateur, un par priorite du cahier des charges.
 * Chaque assertion d'interface est recoupee par une lecture directe de la blockchain.
 * Les scenarios s'enchainent (meme blockchain) : ils tournent dans l'ordre.
 */
import { parseEther, type Address } from "viem";
import { test, expect, connect, walletLog, userSwitchesWalletTo } from "./wallet";
import { deployment, ownerOf, ownedBy, read, balance, increaseTime, gasPaidSince, pub, USERS, FEE } from "./chain";
import { trocExchangeAbi } from "../src/lib/abi/TrocExchange";

test.describe.configure({ mode: "serial" });

const giveBox = (page: import("@playwright/test").Page, id: number) => page.locator('section[aria-label="You give"]').getByRole("checkbox", { name: `NFT #${id}`, exact: true });

async function compose(page: import("@playwright/test").Page, opts: { give: number[]; want: number[]; eth?: { mode: "I add" | "I ask"; amount: string } }) {
  await page.goto(`/propose?want=${opts.want.join(",")}`);
  for (const id of opts.give) await giveBox(page, id).click();
  if (opts.eth) {
    await page.getByRole("radio", { name: opts.eth.mode }).click();
    await page.getByPlaceholder("0.05").fill(opts.eth.amount);
  }
  await page.getByRole("button", { name: "Sign and publish the offer" }).click();
  await page.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  return page.url();
}

const offers: Record<string, string> = {};

test("1. Connexion MetaMask : détection EIP-6963 et connexion", async ({ as }) => {
  const page = await as("alice");
  await page.goto("/");
  await expect(page.getByTestId("env-banner")).toHaveAttribute("data-env", "demo");
  await expect(page.getByTestId("env-banner")).toContainText("Demo environment.");
  await page.getByRole("button", { name: "Connect", exact: true }).first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /MetaMask/ }).first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /MetaMask/ }).first().click();
  await expect(page.getByRole("button", { name: /0x7099|0x70…79C8|0x70\.\.\./ }).first()).toBeVisible();
  const log = await walletLog(page);
  expect(log.some((l) => l.method === "eth_requestAccounts")).toBe(true);
});

test("1b. Mauvais réseau : changement demandé à la connexion, puis blocage si l'utilisateur rechange", async ({ as }) => {
  // Wallet sur Ethereum Mainnet au depart : la connexion doit demander le bon reseau.
  const page = await as("alice", { chainIdHex: "0x1" });
  await page.goto("/propose?want=7");
  await connect(page);
  expect((await walletLog(page)).some((l) => l.method === "wallet_switchEthereumChain")).toBe(true);
  await expect(page.getByTestId("wrong-network")).toHaveCount(0);

  // L'utilisateur repasse sur Mainnet dans son wallet : tout doit etre bloque.
  await userSwitchesWalletTo(page, "0x1");
  await expect(page.getByTestId("wrong-network")).toBeVisible();
  await giveBox(page, 1).click();
  await expect(page.getByRole("button", { name: "Sign and publish the offer" })).toBeDisabled();
  await page.getByRole("button", { name: "Switch to the right network" }).click();
  await expect(page.getByTestId("wrong-network")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign and publish the offer" })).toBeEnabled();
});

test("2. NFT du wallet : exactement ceux détenus on-chain", async ({ as }) => {
  const page = await as("alice");
  await page.goto("/propose");
  await connect(page);
  const onchain = await ownedBy("alice");
  const pan = page.locator('section[aria-label="You give"]');
  await expect(pan.getByRole("checkbox")).toHaveCount(onchain.length);
  for (const id of onchain) await expect(giveBox(page, id)).toBeVisible();
  // Galerie filtree sur le wallet
  await page.goto("/");
  await page.getByLabel("Only my NFTs").check();
  await expect(page.getByRole("heading", { name: /The collection/ })).toContainText(`${onchain.length} NFTs`);
  const status = await (await page.request.get("/api/status")).json();
  expect(status.readPath).toBe("multicall3"); // meme chemin de lecture que Sepolia / Mainnet
});

test("3-4-5-6. Offre 2 contre 2 avec ETH demandé, signée en EIP-712, sans aucun transfert", async ({ as }) => {
  const { exchange, collection } = deployment();
  const page = await as("alice");
  await page.goto("/");
  await connect(page);
  const before = { a: await balance(USERS.alice), fees: await read("accruedFees") };
  offers.main = await compose(page, { give: [1, 2], want: [7, 8], eth: { mode: "I ask", amount: "0.03" } });

  const sig = (await walletLog(page)).find((l) => l.method === "eth_signTypedData_v4");
  expect(sig, "une signature EIP-712 a ete demandee").toBeTruthy();
  const typed = JSON.parse(sig!.params[1] as string);
  expect(typed.primaryType).toBe("Offer");
  expect(typed.domain.verifyingContract.toLowerCase()).toBe(exchange.toLowerCase());
  expect(Number(typed.domain.chainId)).toBe(31337);
  expect(typed.message.collection.toLowerCase()).toBe(collection.toLowerCase());
  expect(typed.message.makerTokenIds.map(String)).toEqual(["1", "2"]);
  expect(typed.message.takerTokenIds.map(String)).toEqual(["7", "8"]);
  expect(String(typed.message.takerEth)).toBe(parseEther("0.03").toString());

  // Signer n'a rien transfere : NFT et ETH en place (seul le gas de l'autorisation a ete paye)
  expect(await ownerOf(1)).toBe(USERS.alice);
  expect(await ownerOf(7)).toBe(USERS.bob);
  expect(await read("accruedFees")).toBe(before.fees);
  expect(await balance(USERS.alice)).toBeLessThanOrEqual(before.a);
  await expect(page.getByText("Pending")).toBeVisible();
});

test("7-8. Exécution atomique par le destinataire et commission de 0,001 ETH", async ({ as }) => {
  const page = await as("bob");
  await page.goto(offers.main);
  await connect(page);
  await expect(page.getByText("0.031 ETH + gas")).toBeVisible();
  const aliceBefore = await balance(USERS.alice);
  const feesBefore = (await read("accruedFees")) as bigint;
  await page.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(page.getByText("Trade completed. The NFTs are in the wallets.")).toBeVisible({ timeout: 60_000 });

  for (const id of [1, 2]) expect(await ownerOf(id)).toBe(USERS.bob);
  for (const id of [7, 8]) expect(await ownerOf(id)).toBe(USERS.alice);
  expect(await balance(USERS.alice)).toBe(aliceBefore + parseEther("0.03"));
  expect((await read("accruedFees")) as bigint).toBe(feesBefore + FEE);
  await expect(page.getByText("Completed").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "verify on the blockchain" })).toBeVisible();
});

test("5b. Compensation ajoutée par l'auteur : dépôt puis versement au destinataire", async ({ as }) => {
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  offers.deposit = await compose(carol, { give: [13], want: [9], eth: { mode: "I add", amount: "0.05" } });
  expect((await read("deposits", [USERS.carol])) as bigint).toBe(parseEther("0.05"));

  const bob = await as("bob");
  await bob.goto(offers.deposit);
  await connect(bob);
  const start = await pub.getBlockNumber();
  const bobBefore = await balance(USERS.bob);
  await bob.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(bob.getByText("Trade completed. The NFTs are in the wallets.")).toBeVisible({ timeout: 60_000 });
  const gas = await gasPaidSince(USERS.bob, start);
  expect(await balance(USERS.bob)).toBe(bobBefore + parseEther("0.05") - FEE - gas);
  expect((await read("deposits", [USERS.carol])) as bigint).toBe(0n);
  expect(await ownerOf(13)).toBe(USERS.bob);
  expect(await ownerOf(9)).toBe(USERS.carol);
});

test("3b. Contre-offre : le destinataire modifie et l'auteur accepte", async ({ as }) => {
  const alice = await as("alice");
  await alice.goto("/");
  await connect(alice);
  offers.parent = await compose(alice, { give: [3], want: [10] });

  const bob = await as("bob");
  await bob.goto(offers.parent);
  await connect(bob);
  await bob.getByRole("link", { name: "Make a counter-offer" }).click();
  await expect(bob.getByRole("heading", { name: "Make a counter-offer" })).toBeVisible();
  await expect(giveBox(bob, 10)).toHaveAttribute("aria-checked", "true");
  await giveBox(bob, 11).click(); // Bob ajoute un second NFT
  await bob.getByRole("button", { name: "Sign and publish the offer" }).click();
  await bob.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  offers.counter = bob.url();
  await expect(bob.getByText("This offer replies to:")).toBeVisible();

  await alice.goto(offers.parent);
  await expect(alice.getByText("Countered").first()).toBeVisible();
  await alice.goto(offers.counter);
  await alice.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(alice.getByText("Trade completed. The NFTs are in the wallets.")).toBeVisible({ timeout: 60_000 });
  expect(await ownerOf(10)).toBe(USERS.alice);
  expect(await ownerOf(11)).toBe(USERS.alice);
  expect(await ownerOf(3)).toBe(USERS.bob);
});

test("9a. Refus par le destinataire puis annulation on-chain par l'auteur", async ({ as }) => {
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  offers.declined = await compose(carol, { give: [14], want: [12] });
  const id = offers.declined.split("/").pop() as `0x${string}`;

  const bob = await as("bob");
  await bob.goto(offers.declined);
  await connect(bob);
  await bob.getByRole("button", { name: "Decline" }).click();
  await expect(bob.getByText("Offer declined.")).toBeVisible();
  expect((await walletLog(bob)).some((l) => l.method === "personal_sign")).toBe(true);

  await carol.goto(offers.declined);
  await expect(carol.getByText("Declined").first()).toBeVisible();
  await carol.getByRole("button", { name: "Cancel the offer on-chain" }).click();
  await expect(carol.getByText(/Offer cancelled on-chain/)).toBeVisible({ timeout: 60_000 });
  expect(await read("isCancelled", [id])).toBe(true);
  await bob.goto(offers.declined);
  await expect(bob.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("9b. Annuler toutes mes offres (nonce) depuis le tableau de bord", async ({ as }) => {
  const alice = await as("alice");
  await alice.goto("/");
  await connect(alice);
  offers.nonce = await compose(alice, { give: [4], want: [15] });
  await alice.goto("/trades");
  await alice.getByRole("tab", { name: "Deposit and security" }).click();
  await alice.getByRole("button", { name: "Cancel all my offers" }).click();
  await expect(alice.getByText("All your offers are cancelled.")).toBeVisible({ timeout: 60_000 });
  expect((await read("nonces", [USERS.alice])) as bigint).toBe(1n);

  const carol = await as("carol");
  await carol.goto(offers.nonce);
  await connect(carol);
  await expect(carol.getByText("Cancelled").first()).toBeVisible();
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("9c. Expiration : statut expiré, plus d'acceptation, contrat qui refuse", async ({ as }) => {
  const bob = await as("bob");
  await bob.goto("/");
  await connect(bob);
  offers.expired = await compose(bob, { give: [12], want: [16] }); // valable 7 jours par defaut
  await increaseTime(8 * 24 * 3600);
  await new Promise((r) => setTimeout(r, 5500)); // cache d'horloge serveur (5 s)

  const carol = await as("carol");
  await carol.goto(offers.expired);
  await connect(carol);
  await expect(carol.getByText("Expired").first()).toBeVisible();
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);

  const stored = await (await carol.request.get(`/api/offers/${offers.expired.split("/").pop()}`)).json();
  const o = stored.offer.offer;
  const offer = { ...o, makerTokenIds: o.makerTokenIds.map(BigInt), takerTokenIds: o.takerTokenIds.map(BigInt), makerEth: BigInt(o.makerEth), takerEth: BigInt(o.takerEth), expiry: BigInt(o.expiry), nonce: BigInt(o.nonce), salt: BigInt(o.salt) };
  await expect(
    pub.simulateContract({ account: USERS.carol as Address, address: deployment().exchange, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, stored.offer.signature], value: FEE }),
  ).rejects.toThrow(/OfferExpired/);
});

test("10. Historique vérifiable : lu sur la blockchain, chaque transaction contrôlée", async ({ as }) => {
  const page = await as("alice");
  await page.goto("/history");
  await expect(page.getByText(/Source: exchange contract events/)).toBeVisible();
  await expect(page.locator("dd").filter({ hasText: /^3$/ })).toBeVisible(); // 3 echanges realises
  await expect(page.getByText("0.003 ETH")).toBeVisible(); // 3 x 0,001

  const verifyLinks = page.getByRole("link", { name: "Verify" });
  await expect(verifyLinks).toHaveCount(3);
  await verifyLinks.first().click();
  await expect(page.getByRole("heading", { name: "Transaction verification" })).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toHaveCount(5);
  await expect(page.getByText("Mismatch")).toHaveCount(0);

  await page.goto("/history");
  await page.getByLabel("Event type").selectOption("cancelled,cancelledAll");
  await expect(page.getByText("Cancellation of all offers")).toBeVisible();
  await expect(page.getByText(/Cancellation of an offer/)).toBeVisible();
});
