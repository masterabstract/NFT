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
const giveSection = (page: Page) => page.locator('section[aria-label="You give"]');
const groupButton = (page: Page, species: string) => giveSection(page).getByRole("button", { name: new RegExp(`^${species}\\b`) });
/** "Je donne" : j'ouvre le groupe de l'espece puis je coche le dragon precis. */
async function pickGive(page: Page, id: number) {
  const group = page.getByRole("group", { name: `Your ${speciesOfId(id)} dragons` });
  if (!(await group.isVisible())) await groupButton(page, speciesOfId(id)).click();
  await group.getByRole("checkbox", { name: `#${id}`, exact: true }).click();
  await expectGive(page, id);
}
async function expectGive(page: Page, id: number) {
  await expect(page.getByRole("button", { name: `Remove dragon ${id}` })).toBeVisible();
}
const requested = (page: Page) => page.getByRole("list", { name: "Requested dragons" });
/** "Je demande" : par traits (avec quantite) ou un dragon precis. */
async function askTraits(page: Page, traits: Record<string, string>, qty = 1) {
  await page.getByRole("radio", { name: "By traits" }).click();
  for (const [k, v] of Object.entries(traits)) await page.getByRole("combobox", { name: k, exact: true }).selectOption(v);
  if (qty > 1) await page.getByRole("spinbutton", { name: "How many dragons" }).fill(String(qty));
  const btn = page.getByRole("button", { name: qty > 1 ? `Ask for ${qty} of these` : "Ask for one of these" });
  await expect(btn).toBeEnabled();
  await btn.click();
}
async function askToken(page: Page, id: number) {
  await page.getByRole("radio", { name: "A precise dragon" }).click();
  await page.getByRole("textbox", { name: "Dragon number" }).fill(String(id));
  await expect(page.getByText("This dragon exists.")).toBeVisible();
  await page.getByRole("button", { name: "Ask for this dragon" }).click();
}

/*
 * Collection de test (blockchain remise a zero, src/lib/mockArt.ts) :
 *   Species = (id - 1) modulo 16 ; Origin = [Volcano, Glacier, Forest][id modulo 3]
 *   Alice #1..#12  : Ember Frost Moss Storm Tide Dune Ash Bloom Shade Spark Stone Mist
 *   Bob   #13..#24 : Thorn Gale Glow Rust Ember Frost Moss Storm Tide Dune Ash Bloom
 *   Carol #25..#36 : Shade Spark Stone Mist Thorn Gale Glow Rust Ember Frost Moss Storm
 */
type Compose = { give: number[]; traits?: Record<string, string>; qty?: number; token?: number; eth?: { mode: "I add" | "I ask"; amount: string } };
async function compose(page: Page, opts: Compose) {
  await page.goto("/propose");
  for (const id of opts.give) await pickGive(page, id);
  if (opts.traits) await askTraits(page, opts.traits, opts.qty);
  if (opts.token) await askToken(page, opts.token);
  if (opts.eth) {
    await page.getByRole("radio", { name: opts.eth.mode }).click();
    await page.getByPlaceholder("0.05").fill(opts.eth.amount);
  }
  await page.getByRole("button", { name: "Sign and publish the offer" }).click();
  await page.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  return page.url();
}

async function setRoot(page: Page, want: Record<string, unknown>): Promise<string> {
  const j = await (await page.request.post("/api/sets/preview", { data: { wants: [want] } })).json();
  return j.wants[0].root.toLowerCase();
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
  await expect(requested(page)).toContainText("Species: Thorn"); // lien ?species=Thorn
  await pickGive(page, 1);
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
  // Un groupe par espece possedee (pas une carte par NFT), chacun avec ses dragons
  await expect(giveSection(page).locator("button[aria-expanded]")).toHaveCount(mySpecies.length);
  for (const id of onchain) await expect(groupButton(page, speciesOfId(id))).toBeVisible();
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

test("3-4-5-6. Offre 2 contre 1 par trait (#2 + #3 contre n'importe quel Thorn) avec ETH demandé, signée en EIP-712, sans transfert", async ({ as }) => {
  const { exchange, collection } = deployment();
  const page = await as("alice");
  await page.goto("/");
  await connect(page);
  // Les 4 traits d'echange sont proposes, avec leurs valeurs et effectifs.
  await page.goto("/propose");
  for (const t of ["Species", "Origin", "Outfit Color", "Tier"]) await expect(page.getByRole("combobox", { name: t, exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Species", exact: true }).locator("option")).toHaveCount(17); // Any + 16
  // Aperçu en direct : combinaison de deux traits
  await page.getByRole("combobox", { name: "Species", exact: true }).selectOption("Ember");
  await page.getByRole("combobox", { name: "Origin", exact: true }).selectOption("Forest");
  await expect(page.getByText("1 dragon matches.")).toBeVisible();

  const before = { a: await balance(USERS.alice), fees: await read("accruedFees") };
  offers.main = await compose(page, { give: [2, 3], traits: { Species: "Thorn" }, eth: { mode: "I ask", amount: "0.03" } });

  const sig = (await walletLog(page)).find((l) => l.method === "eth_signTypedData_v4");
  expect(sig, "une signature EIP-712 a ete demandee").toBeTruthy();
  const typed = JSON.parse(sig!.params[1] as string);
  expect(typed.primaryType).toBe("Offer");
  expect(typed.domain.verifyingContract.toLowerCase()).toBe(exchange.toLowerCase());
  expect(Number(typed.domain.chainId)).toBe(31337);
  expect(typed.message.collection.toLowerCase()).toBe(collection.toLowerCase());
  expect(typed.message.makerTokenIds.map(String)).toEqual(["2", "3"]);
  expect(typed.message.wantRoots.map((r: string) => r.toLowerCase())).toEqual([await setRoot(page, { kind: "traits", traits: { Species: "Thorn" } })]);
  expect(typed.message.taker).toBe("0x0000000000000000000000000000000000000000");
  expect(String(typed.message.takerEth)).toBe(parseEther("0.03").toString());

  // Autorisation pour CES dragons seulement (approve, un par un), jamais pour toute la collection.
  const txData = (await walletLog(page)).filter((l) => l.method === "eth_sendTransaction").map((l) => String((l.params[0] as { data?: string }).data ?? ""));
  expect(txData.filter((d) => d.startsWith("0x095ea7b3"))).toHaveLength(2); // approve(address,uint256) x2
  expect(txData.some((d) => d.startsWith("0xa22cb465"))).toBe(false); // setApprovalForAll
  for (const id of [2n, 3n]) expect(await pub.readContract({ address: collection, abi: erc721Abi, functionName: "getApproved", args: [id] })).toBe(exchange);
  expect(await pub.readContract({ address: collection, abi: erc721Abi, functionName: "isApprovedForAll", args: [USERS.alice, exchange] })).toBe(false);

  // Signer n'a rien transfere : NFT et ETH en place (seul le gas des autorisations a ete paye)
  expect(await ownerOf(2)).toBe(USERS.alice);
  expect(await ownerOf(3)).toBe(USERS.alice);
  expect(await read("accruedFees")).toBe(before.fees);
  expect(await balance(USERS.alice)).toBeLessThanOrEqual(before.a);
  await expect(page.getByText("Pending")).toBeVisible();
  await expect(page.getByRole("region", { name: "You get" }).getByText("Species: Thorn", { exact: true })).toBeVisible();
  await expect(page.getByText("2 dragons qualify")).toBeVisible();
});

test("7-8. N'importe quel détenteur d'un Thorn peut accepter ; exécution atomique (3 dragons) et commission de 0,001 ETH", async ({ as }) => {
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
  await expect(page.getByText("Trade completed: you gave #29 and received #2 + #3.")).toBeVisible({ timeout: 60_000 });
  const carolTx = (await walletLog(page)).filter((l) => l.method === "eth_sendTransaction").map((l) => String((l.params[0] as { data?: string }).data ?? ""));
  expect(carolTx.some((d) => d.startsWith("0xa22cb465"))).toBe(false); // jamais "tous mes NFT"

  expect(await ownerOf(2)).toBe(USERS.carol);
  expect(await ownerOf(3)).toBe(USERS.carol);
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

test("7b. Sans le dragon demandé, pas d'acceptation possible", async ({ as }) => {
  const alice = await as("alice");
  await alice.goto("/");
  await connect(alice);
  offers.noHolder = await compose(alice, { give: [1], traits: { Species: "Rust" } }); // Rust : Bob #16, Carol #32
  const page = await as("dave");
  await page.goto(offers.noHolder);
  await connect(page);
  await expect(page.getByText("To accept, you need a different dragon for each requested line", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);
});

test("5b. ETH ajouté par l'auteure contre un dragon précis : dépôt puis versement à qui accepte", async ({ as }) => {
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  offers.deposit = await compose(carol, { give: [26], token: 19, eth: { mode: "I add", amount: "0.05" } }); // #19 (Moss) est a Bob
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
  offers.parent = await compose(alice, { give: [4], traits: { Species: "Gale" } }); // Alice donne #4 (Storm) ; Gale : Bob #14, Carol #30

  const bob = await as("bob");
  await bob.goto(offers.parent);
  await connect(bob);
  await bob.getByRole("link", { name: "Make a counter-offer" }).click();
  await expect(bob.getByRole("heading", { name: "Make a counter-offer" })).toBeVisible();
  await expectGive(bob, 14); // son Gale, propose d'office
  await expect(requested(bob)).toContainText("#4"); // le dragon d'Alice, demande precisement
  await bob.getByRole("radio", { name: "I ask" }).click();
  await bob.getByPlaceholder("0.05").fill("0.01");
  await bob.getByRole("button", { name: "Sign and publish the offer" }).click();
  await bob.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  offers.counter = bob.url();
  await expect(bob.getByText("This offer replies to:")).toBeVisible();

  // La contre-offre est reservee a Alice.
  const carol = await as("carol");
  await carol.goto(offers.counter);
  await connect(carol);
  await expect(carol.getByText(/reserved for/)).toBeVisible();
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);

  await alice.goto(offers.parent);
  await expect(alice.getByText("Countered").first()).toBeVisible();
  await alice.goto(offers.counter);
  await alice.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(alice.getByText("Trade completed: you gave #4 and received #14.")).toBeVisible({ timeout: 60_000 });
  expect(await ownerOf(14)).toBe(USERS.alice);
  expect(await ownerOf(4)).toBe(USERS.bob);
});

test("9a. Refus d'une contre-offre par sa destinataire, puis annulation on-chain par son auteur", async ({ as }) => {
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  const open = await compose(carol, { give: [27], traits: { Species: "Ash" } }); // Carol donne #27 (Stone) ; Ash : Bob #23, Alice #7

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
  offers.nonce = await compose(alice, { give: [5], traits: { Species: "Dune" } }); // Dune : Bob #22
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
  offers.expired = await compose(bob, { give: [24], traits: { Species: "Glow" } }); // valable 7 jours ; Glow : Carol #31
  await increaseTime(8 * 24 * 3600);
  await new Promise((r) => setTimeout(r, 5500)); // cache d'horloge serveur (5 s)

  const carol = await as("carol");
  await carol.goto(offers.expired);
  await connect(carol);
  await expect(carol.getByText("Expired").first()).toBeVisible();
  await expect(carol.getByRole("button", { name: /Accept the trade/ })).toHaveCount(0);

  const stored = await (await carol.request.get(`/api/offers/${offers.expired.split("/").pop()}`)).json();
  const o = stored.offer.offer;
  const offer = { ...o, makerTokenIds: o.makerTokenIds.map(BigInt), makerEth: BigInt(o.makerEth), takerEth: BigInt(o.takerEth), expiry: BigInt(o.expiry), nonce: BigInt(o.nonce), salt: BigInt(o.salt) };
  const el = await (await carol.request.get(`/api/offers/${stored.offer.id}/eligible?owner=${USERS.carol}`)).json();
  const mine = el.slots[0].find((t: { id: string }) => t.id === "31");
  await expect(
    pub.simulateContract({ account: USERS.carol as Address, address: deployment().exchange, abi: trocExchangeAbi, functionName: "executeOffer", args: [offer, stored.offer.signature, [31n], [mine.proof]], value: FEE }),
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

test("11. Admin : plus de liste d'espèces à enregistrer ; actions réservées à l'administrateur", async ({ as }) => {
  const page = await as("owner");
  await page.goto("/admin");
  await connect(page);
  await expect(page.getByText("You are the contract administrator.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay out fees" })).toBeVisible();
  await expect(page.getByText("Official species list")).toHaveCount(0);

  const bob = await as("bob");
  await bob.goto("/admin");
  await connect(bob);
  await expect(bob.getByText(/Read only/)).toBeVisible();
  await expect(bob.getByRole("button", { name: "Pause trading" })).toHaveCount(0);
});

test("12. 2 contre 3 : deux dragons de la même espèce donnés, un dragon précis et deux par trait demandés", async ({ as }) => {
  // Carol a recu #3 (Moss) au test 7-8, #19 (Moss) au test 5b, et possedait deja #35 (Moss).
  const carol = await as("carol");
  await carol.goto("/");
  await connect(carol);
  await expect(carol.getByRole("article", { name: "Species Moss" })).toContainText("You own ×3");
  await carol.goto("/propose");
  await expect(groupButton(carol, "Moss")).toContainText("×3");
  await groupButton(carol, "Moss").click();
  const picker = carol.getByRole("group", { name: "Your Moss dragons" });
  await expect(picker.getByRole("checkbox")).toHaveCount(3);
  await picker.getByRole("checkbox", { name: "#35", exact: true }).click();
  await picker.getByRole("checkbox", { name: "#19", exact: true }).click();
  await expect(groupButton(carol, "Moss")).toContainText("2 of 3 picked");
  await askToken(carol, 1);
  await askTraits(carol, { Origin: "Forest" }, 2);
  await expect(requested(carol).getByRole("listitem")).toHaveCount(3);
  await expect(carol.getByLabel("Trade balance")).toContainText("#35 + #19");
  await expect(carol.getByLabel("Trade balance")).toContainText("#1 + 2 x Origin: Forest");
  await carol.getByRole("button", { name: "Sign and publish the offer" }).click();
  await carol.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  const sig = (await walletLog(carol)).filter((l) => l.method === "eth_signTypedData_v4").pop();
  const msg = JSON.parse(sig!.params[1] as string).message;
  expect(msg.makerTokenIds.map(String)).toEqual(["35", "19"]);
  const forest = await setRoot(carol, { kind: "traits", traits: { Origin: "Forest" } });
  expect(msg.wantRoots.map((r: string) => r.toLowerCase())).toEqual([await setRoot(carol, { kind: "token", tokenId: "1" }), forest, forest]);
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
  await expect(bob.getByText("In the contract", { exact: true })).toHaveCount(0);
  await expect(bob.getByRole("heading", { name: "Why your wallet may show a warning" })).toBeVisible();
  const nav = bob.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "About" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Admin" })).toHaveCount(0);

  const owner = await as("owner");
  await owner.goto("/about");
  await connect(owner);
  await expect(owner.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Admin" })).toBeVisible();
});
