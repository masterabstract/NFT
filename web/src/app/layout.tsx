import type { Metadata, Viewport } from "next";
import "@fontsource-variable/bricolage-grotesque/standard.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/Header";
import { ConfigNotice } from "@/components/ConfigNotice";
import { COLLECTION_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: { default: "Pocket Dragons Swap", template: "%s | Pocket Dragons Swap" },
  description: `Swap ${COLLECTION_NAME} NFTs wallet to wallet, with no escrow.`,
};

export const viewport: Viewport = { themeColor: "#14151f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <ConfigNotice />
          <Header />
          <main className="relative z-10 mx-auto max-w-6xl px-5 pb-24 pt-8">{children}</main>
          <footer className="relative z-10 border-t border-line/70 px-5 py-6 text-center text-xs text-mist">
            Pocket Dragons Swap never holds your NFTs. Fees: 0.001 ETH per completed trade, plus 1% of any ETH traded. We will never ask for your recovery phrase.
          </footer>
        </Providers>
      </body>
    </html>
  );
}
