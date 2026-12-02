"use client";
import { createConfig as createWagmiConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { createConfig as createPrivyWagmiConfig } from "@privy-io/wagmi";
import { activeChain } from "./chains";
import { PRIVY_ENABLED } from "./config";

export const chain = activeChain();

const transports = { [chain.id]: http(process.env.NEXT_PUBLIC_RPC_URL || undefined) } as Record<typeof chain.id, ReturnType<typeof http>>;

/**
 * Deux modes de connexion :
 * - Privy (NEXT_PUBLIC_PRIVY_APP_ID defini) : Privy gere les connecteurs (MetaMask et autres
 *   wallets, WalletConnect, wallet integre par e-mail) et les expose a wagmi.
 * - Provisoire (sans App ID Privy) : seuls les wallets de navigateur (EIP-6963, ex. MetaMask).
 * Dans les deux cas, tout le reste du site utilise wagmi de la meme facon.
 */
export const wagmiConfig = PRIVY_ENABLED
  ? createPrivyWagmiConfig({ chains: [chain], transports, ssr: true })
  : createWagmiConfig({
      chains: [chain],
      multiInjectedProviderDiscovery: true, // EIP-6963 : MetaMask et les autres extensions s'annoncent
      connectors: [injected()],
      transports,
      ssr: true,
    });
