"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { PrivyProvider, type PrivyClientConfig } from "@privy-io/react-auth";
import { WagmiProvider as PrivyWagmiProvider } from "@privy-io/wagmi";
import { useState, type ReactNode } from "react";
import { wagmiConfig, chain } from "@/lib/wagmi";
import { PRIVY_APP_ID, PRIVY_CLIENT_ID, PRIVY_ENABLED, READ_ONLY, WALLETCONNECT_PROJECT_ID } from "@/lib/config";

/** Apparence Privy alignee sur le site : sombre, accent laiton. */
const privyConfig: PrivyClientConfig = {
  appearance: {
    theme: "dark",
    accentColor: "#c8a45e",
    landingHeader: "Connect to Pocket Dragons Swap",
    showWalletLoginFirst: true,
    walletList: ["metamask", "detected_ethereum_wallets", "coinbase_wallet", "rainbow", "wallet_connect"],
  },
  // En lecture seule, l'e-mail n'a pas d'interet (pas d'echange) : wallets uniquement.
  loginMethods: READ_ONLY ? ["wallet"] : ["wallet", "email"],
  // Connexion par e-mail : un wallet integre est cree pour les utilisateurs qui n'en ont pas.
  embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
  defaultChain: chain,
  supportedChains: [chain],
  ...(WALLETCONNECT_PROJECT_ID ? { walletConnectCloudProjectId: WALLETCONNECT_PROJECT_ID } : {}),
};

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } }));

  if (PRIVY_ENABLED) {
    return (
      <PrivyProvider appId={PRIVY_APP_ID} {...(PRIVY_CLIENT_ID ? { clientId: PRIVY_CLIENT_ID } : {})} config={privyConfig}>
        <QueryClientProvider client={queryClient}>
          <PrivyWagmiProvider config={wagmiConfig}>{children}</PrivyWagmiProvider>
        </QueryClientProvider>
      </PrivyProvider>
    );
  }

  // Configuration provisoire sans Privy : wallets de navigateur uniquement.
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
