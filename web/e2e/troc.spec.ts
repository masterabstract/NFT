/**
 * Une serie de scenarios reels dans le navigateur, un par priorite du cahier des charges.
 * Chaque assertion d'interface est recoupee par une lecture directe de la blockchain.
 * Les scenarios s'enchainent (meme blockchain) : ils tournent dans l'ordre.
 */
import { erc721Abi, parseEther, type Address } from "viem";
import { test, expect, connect, walletLog, userSwitchesWalletTo } from "./wallet";
import { deployment, ownerOf, ownedBy, read, balance, increaseTime, gasPaidSince, pub, USERS, FEE } from "./chain";
import { trocExchangeAbi } from "../src/lib/abi/TrocExchange";

test.describe.configure({ mode: "serial" });

type Page = import("@playwright/test").Page;
const SPECIES = ["Ember", "Frost", "Moss", "Storm", "Tide", "Dune", "Ash", "Bloom", "Shade", "Spark", "Stone", "Mist", "Thorn", "Gale", "Glow", "Rust"];
const speciesOfId = (id: number) => SPECIES[(id - 1) % 16];
const giveCard = (page: Page, id: number) => page.getByRole("radio", { name: `Give species ${speciesOfId(id)}`, exact: true });
/** "Je donne" : je choisis l'espece, puis le dragon precis si j'en ai plusieurs de cette espece. */
async function pickGive(page: Page, id: number) {
  await giveCard(page, id).click();
  const several = page.getByRole("radiogroup", { name: `Your ${speciesOfId(id)} dragons` });
  if (await several.count()) await several.getByRole("checkbox", { name: `#${id}`, exact: true }).click();
  await expectGive(page, id);
}
async function expectGive(page: Page, id: number) {
  await expect(giveCard(page, id)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('section[aria-label="You give"] header')).toContainText(`#${id}`);
}
const speciesCard = (page: import("@playwright/test").Page, label: string) => page.getByRole("radio", { name: `Species ${label}`, exact: true });

/*
 * Collection de test (blockchain remise a zero) : espece = (id - 1) modulo 16.
 *   Alice #1..#12  : Ember Frost Moss Storm Tide Dune Ash Bloom Shade Spark Stone Mist
 *   Bob   #13..#24 : Thorn Gale Glow Rust Ember Frost Moss Storm Tide Dune Ash Bloom
 *   Carol #25..#36 : Shade Spark Stone Mist Thorn Gale Glow Rust Ember Frost Moss Storm
 */
async function compose(page: import("@playwright/test").Page, opts: { give: number; species: string; eth?: { mode: "I add" | "I ask"; amount: string } }) {
  await page.goto("/propose");
  await pickGive(page, opts.give);
  await speciesCard(page, opts.species).click();
  if (opts.eth) {
    await page.getByRole("radio", { name: opts.eth.mode }).click();
    await page.getByPlaceholder("0.05").fill(opts.eth.amount);
  }
  await page.getByRole("button", { name: "Sign and publish the offer" }).click();
  await page.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  return page.url();
}

async function speciesRoot(page: import("@playwright/test").Page, label: string): Promise<`0x${string}`> {
  const j = await (await page.request.get("/api/species")).json();
  return j.species.find((s: { label: string }) => s.label === label).root;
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
  await page.goto("/propose?species=Thorn");
  await connect(page);
  expect((await walletLog(page)).some((l) => l.method === "wallet_switchEthereumChain")).toBe(true);
  await expect(page.getByTestId("wrong-network")).toHaveCount(0);

  // L'utilisateur repasse sur Mainnet dans son wallet : tout doit etre bloque.
  await userSwitchesWalletTo(page, "0x1");
  await expect(page.getByTestId("wrong-network")).toBeVisible();
  await pickGive(page, 1);
  await expect(speciesCard(page, "Thorn")).toHaveAttribute("aria-checked", "true");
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
  const mySpecies = [...new Set(onchain.map(speciesOfId))];
  // Une carte par espece possedee (pas une carte par NFT)
  await expect(page.getByRole("radiogroup", { name: "Species you give" }).getByRole("radio")).toHaveCount(mySpecies.length);
  for (const id of onchain) await expect(giveCard(page, id)).toBeVisible();
  // Galerie : une carte par espece (16), et mes dragons regroupes par espece
  await page.goto("/");
  await expect(page.getByRole("article", { name: /^Species / })).toHaveCount(16);
  await expect(page.getByTestId("owned-count")).toHaveText(`You own ${onchain.length} dragons`);
  await page.getByLabel("Only my species").check();
  await expect(page.getByRole("article", { name: /^Species / })).toHaveCount(mySpecies.length);
  await expect(page.getByRole("article", { name: "Species Ember" })).toContainText("You own ×1");
  // Recherche par numero
  await page.getByPlaceholder("Find a dragon by number").fill("12");
  await expect(page.getByRole("link", { name: /#12\b/ }).first()).toBeVisible();
  const status = await (await page.request.get("/api/status")).json();
  expect(status.readPath).toBe("multicall3"); // meme chemin de lecture que Sepolia / Mainnet
});

test("3-4-5-6. Offre par espèce (mon Frost contre n'importe quel Thorn) avec ETH demandé, signée en EIP-712, sans transfert", async ({ as }) => {
  const { exchange, collection } = deployment();
  const page = await as("alice");
  await page.goto("/");
  await connect(page);
  // Les 16 especes sont proposees, avec leur effectif.
  await page.goto("/propose");
  await expect(page.getByRole("radiogroup", { name: "Species you want" }).getByRole("radio")).toHaveCount(16);
  const before = { a: await balance(USERS.alice), fees: await read("accruedFees") };
  offers.main = await compose(page, { give: 2, species: "Thorn", eth: { mode: "I ask", amount: "0.03" } });

  const sig = (await walletLog(page)).find((l) => l.method === "eth_signTypedData_v4");
  expect(sig, "une signature EIP-712 a ete demandee").toBeTruthy();
  const typed = JSON.parse(sig!.params[1] as string);
  expect(typed.primaryType).toBe("Offer");
  expect(typed.domain.verifyingContract.toLowerCase()).toBe(exchange.toLowerCase());
  expect(Number(typed.domain.chainId)).toBe(31337);
  expect(typed.message.collection.toLowerCase()).toBe(collection.toLowerCase());
  expect(String(typed.message.makerTokenId)).toBe("2");
  expect(typed.message.speciesRoot.toLowerCase()).toBe(await speciesRoot(page, "Thorn"));
  expect(typed.message.taker).toBe("0x0000000000000000000000000000000000000000");
  expect(String(typed.message.takerEth)).toBe(parseEther("0.03").toString());

  // Autorisation pour CE dragon seulement (approve), jamais pour toute la collection (setApprovalForAll).
  const txData = (await walletLog(page)).filter((l) => l.method === "eth_sendTransaction").map((l) => String((l.params[0] as { data?: string }).data ?? ""));
  expect(txData.some((d) => d.startsWith("0x095ea7b3"))).toBe(true); // approve(address,uint256)
  expect(txData.some((d) => d.startsWith("0xa22cb465"))).toBe(false); // setApprovalForAll
  expect(await pub.readContract({ address: collection, abi: erc721Abi, functionName: "getApproved", args: [2n] })).toBe(exchange);
  expect(await pub.readContract({ address: collection, abi: erc721Abi, functionName: "isApprovedForAll", args: [USERS.alice, exchange] })).toBe(false);

  // Signer n'a rien transfere : NFT et ETH en place (seul le gas de l'autorisation a ete paye)
  expect(await ownerOf(2)).toBe(USERS.alice);
  expect(await read("accruedFees")).toBe(before.fees);
  expect(await balance(USERS.alice)).toBeLessThanOrEqual(before.a);
  await expect(page.getByText("Pending")).toBeVisible();
  await expect(page.getByText("Any Thorn", { exact: true })).toBeVisible();
});

test("7-8. N'importe quel détenteur de l'espèce peut accepter ; exécution atomique et commission de 0,001 ETH", async ({ as }) => {
  // Bob (Thorn #13) voit le bouton d'acceptation...
  const bob = await as("bob");
  await bob.goto(offers.main);
  await connect(bob);
  await expect(bob.getByRole("button", { name: /Accept the trade/ })).toBeVisible();
  // ... mais c'est Carol (Thorn #29) qui accepte.
  const page = await as("carol");
  await page.goto(offers.main);
  await connect(page);
  await expect(page.getByText("0.031 ETH + gas")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "#29" })).toHaveAttribute("aria-checked", "true");
  const aliceBefore = await balance(USERS.alice);
  const feesBefore = (await read("accruedFees")) as bigint;
  await page.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(page.getByText("Trade completed: you gave #29 and received #2.")).toBeVisible({ timeout: 60_000 });
  const carolTx = (await walletLog(page)).filter((l) => l.method === "eth_sendTransaction").map((l) => String((l.params[0] as { data?: string }).data ?? ""));
  expect(carolTx.some((d) => d.startsWith("0xa22cb465"))).toBe(false); // jamais "tous mes NFT"

  expect(await ownerOf(2)).toBe(USERS.carol);
  expect(await ownerOf(29)).toBe(USERS.alice);
  expect(await ownerOf(13)).toBe(USERS.bob);
  // 1 % retenu sur l'ETH recu : Alice touche 0,0297 ETH ; tresorerie : 0,001 + 0,0003 ETH.
  expect(await balance(USERS.alice)).toBe(aliceBefore + parseEther("0.0297"));
  expect((await read("accruedFees")) as bigint).toBe(feesBefore + FEE + parseEther("0.0003"));
  await expect(page.getByText("Completed").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "verify on the blockchain" })).toBeVisible();

  await bob.goto(offers.main);
  await expect(bob.getByText("Completed").first()).toBeVisible();
  await expect(bob.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("7b. Sans dragon de l'espèce demandée, pas d'acceptation possible", async ({ as }) => {
  const alice = await as("alice");
  await alice.goto("/");
  await connect(alice);
  offers.noHolder = await compose(alice, { give: 1, species: "Rust" }); // Rust : Bob #16, Carol #32
  const page = await as("dave");
  await page.goto(offers.noHolder);
  await connect(page);
  await expect(page.getByText("You need a Rust to accept this offer.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("5b. ETH ajouté par l'auteure : dépôt puis versement à qui accepte", async ({ as }) => {
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  offers.deposit = await compose(carol, { give: 26, species: "Moss", eth: { mode: "I add", amount: "0.05" } }); // Moss : Bob #19
  expect((await read("deposits", [USERS.carol])) as bigint).toBe(parseEther("0.05"));

  const bob = await as("bob");
  await bob.goto(offers.deposit);
  await connect(bob);
  const start = await pub.getBlockNumber();
  const bobBefore = await balance(USERS.bob);
  await bob.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(bob.getByText("Trade completed: you gave #19 and received #26.")).toBeVisible({ timeout: 60_000 });
  const gas = await gasPaidSince(USERS.bob, start);
  expect(await balance(USERS.bob)).toBe(bobBefore + parseEther("0.0495") - FEE - gas);
  expect((await read("deposits", [USERS.carol])) as bigint).toBe(0n);
  expect(await ownerOf(26)).toBe(USERS.bob);
  expect(await ownerOf(19)).toBe(USERS.carol);
});

test("3b. Contre-offre réservée à l'auteur : préremplie, puis acceptée", async ({ as }) => {
  const alice = await as("alice");
  await alice.goto("/");
  await connect(alice);
  offers.parent = await compose(alice, { give: 3, species: "Gale" }); // Alice donne #3 (Moss) ; Gale : Bob #14, Carol #30

  const bob = await as("bob");
  await bob.goto(offers.parent);
  await connect(bob);
  await bob.getByRole("link", { name: "Make a counter-offer" }).click();
  await expect(bob.getByRole("heading", { name: "Make a counter-offer" })).toBeVisible();
  await expectGive(bob, 14); // son Gale
  await expect(speciesCard(bob, "Moss")).toHaveAttribute("aria-checked", "true"); // l'espece du dragon d'Alice
  await expect(speciesCard(bob, "Rust")).toBeDisabled(); // Alice n'a aucun Rust : impossible de lui en demander un
  await bob.getByRole("radio", { name: "I ask" }).click();
  await bob.getByPlaceholder("0.05").fill("0.01");
  await bob.getByRole("button", { name: "Sign and publish the offer" }).click();
  await bob.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  offers.counter = bob.url();
  await expect(bob.getByText("This offer replies to:")).toBeVisible();

  // Carol a un Moss (#19, #35) mais la contre-offre est reservee a Alice.
  const carol = await as("carol");
  await carol.goto(offers.counter);
  await connect(carol);
  await expect(carol.getByText(/reserved for/)).toBeVisible();
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);

  await alice.goto(offers.parent);
  await expect(alice.getByText("Countered").first()).toBeVisible();
  await alice.goto(offers.counter);
  await alice.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(alice.getByText("Trade completed: you gave #3 and received #14.")).toBeVisible({ timeout: 60_000 });
  expect(await ownerOf(14)).toBe(USERS.alice);
  expect(await ownerOf(3)).toBe(USERS.bob);
});

test("9a. Refus d'une contre-offre par sa destinataire, puis annulation on-chain par son auteur", async ({ as }) => {
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  const open = await compose(carol, { give: 27, species: "Ash" }); // Carol donne #27 (Stone) ; Ash : Bob #23, Alice #7

  const bob = await as("bob");
  await bob.goto(open);
  await connect(bob);
  await expect(bob.getByRole("button", { name: "Decline" })).toHaveCount(0); // offre ouverte : pas de refus
  await bob.getByRole("link", { name: "Make a counter-offer" }).click();
  await expectGive(bob, 23);
  await bob.getByRole("button", { name: "Sign and publish the offer" }).click();
  await bob.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  offers.declined = bob.url();
  const id = offers.declined.split("/").pop() as `0x${string}`;

  await carol.goto(offers.declined);
  await carol.getByRole("button", { name: "Decline" }).click();
  await expect(carol.getByText("Offer declined.")).toBeVisible();
  expect((await walletLog(carol)).some((l) => l.method === "personal_sign")).toBe(true);

  await bob.goto(offers.declined);
  await expect(bob.getByText("Declined").first()).toBeVisible();
  await bob.getByRole("button", { name: "Cancel the offer on-chain" }).click();
  await expect(bob.getByText(/Offer cancelled on-chain/)).toBeVisible({ timeout: 60_000 });
  expect(await read("isCancelled", [id])).toBe(true);
  await carol.goto(offers.declined);
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("9b. Annuler toutes mes offres (nonce) depuis le tableau de bord", async ({ as }) => {
  const alice = await as("alice");
  await alice.goto("/");
  await connect(alice);
  offers.nonce = await compose(alice, { give: 4, species: "Dune" }); // Dune : Bob #22
  await alice.goto("/trades");
  await alice.getByRole("tab", { name: "Deposit and security" }).click();
  await alice.getByRole("button", { name: "Cancel all my offers" }).click();
  await expect(alice.getByText("All your offers are cancelled.")).toBeVisible({ timeout: 60_000 });
  expect((await read("nonces", [USERS.alice])) as bigint).toBe(1n);

  const bob = await as("bob");
  await bob.goto(offers.nonce);
  await connect(bob);
  await expect(bob.getByText("Cancelled").first()).toBeVisible();
  await expect(bob.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("9c. Expiration : statut expiré, plus d'acceptation, contrat qui refuse", async ({ as }) => {
  const bob = await as("bob");
  await bob.goto("/");
  await connect(bob);
  offers.expired = await compose(bob, { give: 24, species: "Glow" }); // valable 7 jours ; Glow : Carol #31
  await increaseTime(8 * 24 * 3600);
  await new Promise((r) => setTimeout(r, 5500)); // cache d'horloge serveur (5 s)

  const carol = await as("carol");
  await carol.goto(offers.expired);
  await connect(carol);
  await expect(carol.getByText("Expired").first()).toBeVisible();
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);

  const stored = await (await carol.request.get(`/api/offers/${offers.expired.split("/").pop()}`)).json();
  const o = stored.offer.offer;
  const offer = { ...o, makerTokenId: BigInt(o.makerTokenId), makerEth: BigInt(o.makerEth), takerEth: BigInt(o.takerEth), expiry: BigInt(o.expiry), nonce: BigInt(o.nonce), salt: BigInt(o.salt) };
  const el = await (await carol.request.get(`/api/species/eligible?root=${o.speciesRoot}&owner=${USERS.carol}`)).json();
  const mine = el.tokens.find((t: { id: string }) => t.id === "31");
  await expect(
    pub.simulateContract({ account: USERS.carol as Address, address: deployment().exchange, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, stored.offer.signature, 31n, mine.proof], value: FEE }),
  ).rejects.toThrow(/OfferExpired/);
});

test("10. Historique vérifiable : lu sur la blockchain, chaque transaction contrôlée", async ({ as }) => {
  const page = await as("alice");
  await page.goto("/history");
  await expect(page.getByText(/Source: exchange contract events/)).toBeVisible();
  await expect(page.locator("dd").filter({ hasText: /^3$/ })).toBeVisible(); // 3 echanges realises
  await expect(page.getByText("0.0039 ETH")).toBeVisible(); // 3 x 0,001 + 1 % de (0,03 + 0,05 + 0,01)

  const verifyLinks = page.getByRole("link", { name: "Verify" });
  await expect(verifyLinks).toHaveCount(3);
  await verifyLinks.first().click();
  await expect(page.getByRole("heading", { name: "Transaction verification" })).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toHaveCount(6);
  await expect(page.getByText("Mismatch")).toHaveCount(0);

  await page.goto("/history");
  await page.getByLabel("Event type").selectOption("cancelled,cancelledAll");
  await expect(page.getByText("Cancellation of all offers")).toBeVisible();
  await expect(page.getByText(/Cancellation of an offer/)).toBeVisible();
});

test("11. Admin : liste officielle des espèces, retrait puis réenregistrement on-chain", async ({ as }) => {
  const page = await as("owner");
  await page.goto("/admin");
  await connect(page);
  await expect(page.getByText("You are the contract administrator.")).toBeVisible();
  const rows = page.getByTestId("species-row");
  await expect(rows).toHaveCount(16);
  await expect(rows.filter({ hasText: "Registered" })).toHaveCount(16);
  const root = await speciesRoot(page, "Ember");

  await rows.filter({ hasText: "Ember" }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Ember removed from the official list.")).toBeVisible({ timeout: 60_000 });
  expect(await pub.readContract({ address: deployment().exchange, abi: trocExchangeAbi, functionName: "isSpeciesRoot", args: [root] })).toBe(false);
  await expect(rows.filter({ hasText: "Ember" })).toContainText("Not registered");

  await page.getByRole("button", { name: "Register 1 species in the contract" }).click();
  await expect(page.getByText("1 species registered in the contract.")).toBeVisible({ timeout: 60_000 });
  expect(await pub.readContract({ address: deployment().exchange, abi: trocExchangeAbi, functionName: "isSpeciesRoot", args: [root] })).toBe(true);

  // Un non-administrateur voit la liste, sans aucun bouton d'action.
  const bob = await as("bob");
  await bob.goto("/admin");
  await connect(bob);
  await expect(bob.getByTestId("species-row")).toHaveCount(16);
  await expect(bob.getByRole("button", { name: "Remove" })).toHaveCount(0);
});

test("12. Plusieurs dragons de la même espèce : une seule carte (×2), puis choix du dragon précis donné", async ({ as }) => {
  // Carol a recu #19 (Moss) au test 5b et possedait deja #35 (Moss).
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  await expect(carol.getByRole("article", { name: "Species Moss" })).toContainText("You own ×2");
  await carol.goto("/propose");
  await expect(giveCard(carol, 35)).toContainText("you own ×2");
  await giveCard(carol, 35).click();
  const picker = carol.getByRole("radiogroup", { name: "Your Moss dragons" });
  await expect(picker.getByRole("checkbox")).toHaveCount(2);
  await picker.getByRole("checkbox", { name: "#35", exact: true }).click();
  await expectGive(carol, 35);
  await speciesCard(carol, "Frost").click();
  await carol.getByRole("button", { name: "Sign and publish the offer" }).click();
  await carol.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  const sig = (await walletLog(carol)).filter((l) => l.method === "eth_signTypedData_v4").pop();
  expect(String(JSON.parse(sig!.params[1] as string).message.makerTokenId)).toBe("35");
});

test("13. Page About publique : contrats et espèces lus on-chain ; lien Admin réservé à l'administrateur", async ({ as }) => {
  const { exchange, collection } = deployment();
  const bob = await as("bob");
  await bob.goto("/about");
  await connect(bob);
  await expect(bob.getByText(exchange, { exact: true })).toBeVisible();
  await expect(bob.getByText(collection, { exact: true })).toBeVisible();
  await expect(bob.getByText(USERS.owner, { exact: true })).toBeVisible(); // administrateur
  await expect(bob.getByText(deployment().treasury, { exact: true })).toBeVisible(); // tresorerie
  await expect(bob.getByTestId("public-species-row")).toHaveCount(16);
  await expect(bob.getByRole("heading", { name: "Why your wallet may show a warning" })).toBeVisible();
  const nav = bob.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "About" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Admin" })).toHaveCount(0);

  const owner = await as("owner");
  await owner.goto("/about");
  await connect(owner);
  await expect(owner.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Admin" })).toBeVisible();
});
