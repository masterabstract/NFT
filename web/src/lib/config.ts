import { getAddress, isAddress, type Address } from "viem";

/**
 * Configuration PUBLIQUE (exposee au navigateur). Aucun secret ici.
 * Toutes les valeurs viennent de .env.local (voir .env.example).
 */

function optionalAddress(value: string | undefined): Address | null {
  if (!value || !isAddress(value)) return null;
  return getAddress(value);
}

export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 11155111);

/**
 * Collection OFFICIELLE du projet, sur Ethereum Mainnet (fournie par le porteur du projet).
 * Sur Mainnet, c'est la SEULE collection acceptee. Sur Sepolia elle n'existe pas :
 * on y utilise une collection de TEST.
 */
export const OFFICIAL_COLLECTION_MAINNET = "0x49a102A0c04723739F601C158b5d13920aB59D4D" as const;

/**
 * Echanges REELS sur Mainnet (autorises par le porteur du projet le 2 decembre 2026).
 * Double verrou : NEXT_PUBLIC_MAINNET_TRADING=true ET l'adresse du contrat d'echange deploye.
 * Sans les deux, Mainnet reste en LECTURE SEULE (galerie, aucune signature ni transaction).
 */
const MAINNET_EXCHANGE = optionalAddress(process.env.NEXT_PUBLIC_EXCHANGE_ADDRESS);
export const MAINNET_TRADING = CHAIN_ID === 1 && process.env.NEXT_PUBLIC_MAINNET_TRADING === "true" && MAINNET_EXCHANGE !== null;
export const READ_ONLY = CHAIN_ID === 1 && !MAINNET_TRADING;

/**
 * Environnement affiche a l'ecran :
 * - "demo"             : blockchain locale anvil, collection de test (simulation)
 * - "demo-fork"        : copie locale de Mainnet, collection officielle (simulation)
 * - "testnet"          : Sepolia, vraies transactions sur un reseau de test (ETH sans valeur)
 * - "mainnet-readonly" : Ethereum Mainnet, collection officielle, consultation uniquement
 * - "mainnet"          : Ethereum Mainnet, VRAIES transactions (vrai ETH, vrais dragons)
 */
export type AppEnv = "demo" | "demo-fork" | "testnet" | "mainnet-readonly" | "mainnet";
export const APP_ENV: AppEnv = READ_ONLY
  ? "mainnet-readonly"
  : MAINNET_TRADING
    ? "mainnet"
    : process.env.NEXT_PUBLIC_APP_ENV === "demo-fork"
    ? "demo-fork"
    : CHAIN_ID === 31337
      ? "demo"
      : "testnet";

/** Collection autorisee. Sur Mainnet : toujours la collection officielle, quoi que dise .env. */
export const COLLECTION_ADDRESS: Address | null = CHAIN_ID === 1
  ? OFFICIAL_COLLECTION_MAINNET
  : optionalAddress(process.env.NEXT_PUBLIC_COLLECTION_ADDRESS);

/** Contrat TrocExchange. Absent en lecture seule (verrou). */
export const EXCHANGE_ADDRESS: Address | null = READ_ONLY ? null : MAINNET_EXCHANGE;

export const COLLECTION_NAME = process.env.NEXT_PUBLIC_COLLECTION_NAME ?? (CHAIN_ID === 1 ? "Official collection" : "Collection");

/**
 * Privy : identifiant d'application PUBLIC (gratuit sur https://dashboard.privy.io).
 * Absent = configuration provisoire : seuls les wallets de navigateur (MetaMask) peuvent se connecter.
 */
/** Nettoie une valeur collee (espaces, guillemets) : erreur de saisie tres frequente. */
const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();
const RAW_PRIVY_APP_ID = clean(process.env.NEXT_PUBLIC_PRIVY_APP_ID);
/**
 * Un App ID Privy fait exactement 25 caracteres (regle verifiee dans le code de Privy), lettres minuscules et chiffres (ex. "clpispdty00ycl80fpueukbhl").
 * Une valeur d'une autre forme (App Secret, Client ID, URL...) ferait planter le site : on la refuse
 * et le site passe en mode provisoire avec un message, au lieu d'echouer au deploiement.
 */
export const PRIVY_APP_ID_INVALID = RAW_PRIVY_APP_ID.length > 0 && !/^[a-z0-9]{25}$/.test(RAW_PRIVY_APP_ID);
export const PRIVY_APP_ID = PRIVY_APP_ID_INVALID ? "" : RAW_PRIVY_APP_ID;
export const PRIVY_CLIENT_ID = clean(process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID);
export const PRIVY_ENABLED = PRIVY_APP_ID.length > 0;

/** Facultatif : projectId WalletConnect propre (https://cloud.reown.com). Sinon Privy utilise le sien. */
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";

/** Commission fixe, identique a TrocExchange.FEE (verifiee on-chain, ceci n'est qu'un affichage). */
export const FEE_WEI = 1_000_000_000_000_000n; // 0.001 ETH

/** Commission de 1 % sur l'ETH echange, retenue sur l'ETH recu (identique a TrocExchange.ETH_FEE_BPS). */
export const ETH_FEE_BPS = 100n;
export const ethFeeOf = (amount: bigint) => (amount * ETH_FEE_BPS) / 10_000n;

export const MAX_TOKENS_PER_SIDE = 20;

/** La galerie fonctionne des que la collection est connue. */
export const HAS_COLLECTION = Boolean(COLLECTION_ADDRESS);

/** Les echanges exigent le contrat d'echange ET un reseau qui n'est pas en lecture seule. */
export const TRADING_ENABLED = Boolean(COLLECTION_ADDRESS && EXCHANGE_ADDRESS) && !READ_ONLY;

export const EXPLORER_URL =
  CHAIN_ID === 11155111 ? "https://sepolia.etherscan.io" : CHAIN_ID === 1 ? "https://etherscan.io" : null;
