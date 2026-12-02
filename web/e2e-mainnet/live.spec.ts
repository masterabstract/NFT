/**
 * REPETITION GENERALE du mode Mainnet REEL, sur une chaine LOCALE qui se presente comme Mainnet
 * (chainId 1), deployee par le vrai script (voir rehearsal.sh). Collection de test a l'adresse
 * officielle : 12 dragons, especes Ember / Frost / Moss / Storm (doublure OpenSea).
 *   Alice #1..#6  : Ember Frost Moss Storm Ember Frost
 *   Bob   #7..#12 : Moss Storm Ember Frost Moss Storm
 * Rang de rarete (doublure) : jeton N -> #(1425 - N).
 */
import { createPublicClient, http, erc721Abi, parseEther, type Address } from "viem";
import { mainnet } from "viem/chains";
import { test, expect, connect } from "../e2e/wallet";
import { USERS, FEE } from "../e2e/chain";
import { trocExchangeAbi } from "../src/lib/abi/TrocExchange";

const OFFICIAL = "0x49a102A0c04723739F601C158b5d13920aB59D4D";
const pub = createPublicClient({ chain: mainnet, transport: http("http://127.0.0.1:8545"), cacheTime: 0 });
const opts = { chainIdHex: "0x1", rpcChainIdHex: "0x1" };
const rank = (id: number) => "#" + String(1425 - id).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
let EXCHANGE: Address;
let offerUrl = "";

test.describe.configure({ mode: "serial" });

test("Configuration : Mainnet, échanges ouverts, contrat cohérent avec la collection officielle", async ({ as }) => {
  const page = await as("alice", opts);
  const status = await (await page.request.get("/api/status")).json();
  expect(status.env).toBe("mainnet");
  expect(status.chainId).toBe(1);
  expect(status.tradingEnabled).toBe(true);
  expect(status.readOnly).toBe(false);
  expect(status.collection.address).toBe(OFFICIAL);
  expect(status.exchange.deployed).toBe(true);
  expect(status.exchange.consistent).toBe(true);
  EXCHANGE = status.exchange.address;
  expect(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "owner" })).toBe(USERS.owner);
  expect(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "treasury" })).toBe(USERS.owner);
  await page.goto("/");
  await expect(page.getByTestId("env-banner")).toHaveAttribute("data-env", "mainnet");
  await expect(page.getByTestId("env-banner")).toContainText("trades here are real");
});

test("Admin : enregistrement des espèces dans le contrat", async ({ as }) => {
  const page = await as("owner", opts);
  await page.goto("/admin");
  await connect(page);
  await expect(page.getByTestId("species-row")).toHaveCount(4);
  await page.getByRole("button", { name: "Register 4 species in the contract" }).click();
  await expect(page.getByText("4 species registered in the contract.")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("species-row").filter({ hasText: "Registered" })).toHaveCount(4);
});

test("Alice propose son #1 424 (Ember) contre n'importe quel Moss, en demandant 0,01 ETH", async ({ as }) => {
  const page = await as("alice", opts);
  await page.goto("/propose");
  await connect(page);
  await page.getByRole("radio", { name: "Give species Ember", exact: true }).click();
  // Deux Ember : choix du dragon precis (#1 424 = jeton 1)
  await page.getByRole("radiogroup", { name: "Your Ember dragons" }).getByRole("checkbox", { name: rank(1), exact: true }).click();
  await page.getByRole("radio", { name: "Species Moss", exact: true }).click();
  await page.getByRole("radio", { name: "I ask" }).click();
  await page.getByPlaceholder("0.05").fill("0.01");
  await page.getByRole("button", { name: "Sign and publish the offer" }).click();
  await page.waitForURL(/\/trades\/0x[0-9a-f]{64}$/, { timeout: 60_000 });
  offerUrl = page.url();
  await expect(page.getByText("Pending")).toBeVisible();
  expect(await pub.readContract({ address: OFFICIAL, abi: erc721Abi, functionName: "ownerOf", args: [1n] })).toBe(USERS.alice);
});

test("Bob accepte avec un de ses Moss : échange réel, 0,001 ETH à la trésorerie", async ({ as }) => {
  const page = await as("bob", opts);
  await page.goto(offerUrl);
  await connect(page);
  await expect(page.getByText("0.011 ETH + gas")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Your Moss dragons" }).getByRole("checkbox", { name: rank(11), exact: true }).click();
  const aliceBefore = await pub.getBalance({ address: USERS.alice as Address });
  const feesBefore = await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" });
  await page.getByRole("button", { name: /Accept the trade/ }).click();
  await expect(page.getByText(`Trade completed: you gave ${rank(11)} and received ${rank(1)}.`)).toBeVisible({ timeout: 60_000 });
  expect(await pub.readContract({ address: OFFICIAL, abi: erc721Abi, functionName: "ownerOf", args: [1n] })).toBe(USERS.bob);
  expect(await pub.readContract({ address: OFFICIAL, abi: erc721Abi, functionName: "ownerOf", args: [11n] })).toBe(USERS.alice);
  // Alice touche 99 % des 0,01 ETH ; tresorerie : 0,001 ETH fixe + 1 % (0,0001 ETH).
  expect(await pub.getBalance({ address: USERS.alice as Address })).toBe(aliceBefore + parseEther("0.0099"));
  expect(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" })).toBe(feesBefore + FEE + parseEther("0.0001"));
});

test("Admin : versement des commissions à la trésorerie, historique on-chain", async ({ as }) => {
  const page = await as("owner", opts);
  await page.goto("/admin");
  await connect(page);
  const before = await pub.getBalance({ address: USERS.owner as Address });
  await page.getByRole("button", { name: "Pay out fees" }).click();
  await expect(page.getByText("Fees paid out to the treasury.")).toBeVisible({ timeout: 60_000 });
  expect(await pub.readContract({ address: EXCHANGE, abi: trocExchangeAbi, functionName: "accruedFees" })).toBe(0n);
  const after = await pub.getBalance({ address: USERS.owner as Address });
  expect(after > before - parseEther("0.0005")).toBe(true); // +0,001 ETH moins le gas
  await page.goto("/history");
  await expect(page.getByText("Trade").first()).toBeVisible();
  await expect(page.getByText(rank(1)).first()).toBeVisible();
});
