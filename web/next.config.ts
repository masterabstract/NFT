import type { NextConfig } from "next";

/** En-tetes de securite. La CSP reste permissive sur img-src (images NFT depuis IPFS/HTTPS). */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // HTTPS impose pendant 1 an (ignore en http local).
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // CSP minimale qui ne casse ni Privy ni WalletConnect : pas de plugins, pas de <base> detourne,
  // pas d'integration du site dans un cadre tiers.
  { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Reduit la memoire du build (l'integration Privy alourdit nettement l'application).
  experimental: { webpackMemoryOptimizations: true, cpus: 2 },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  webpack: (config) => {
    // Dependances optionnelles de WalletConnect / MetaMask SDK inutiles cote web.
    config.externals.push("pino-pretty", "lokijs", "encoding");
    config.resolve.fallback = { ...config.resolve.fallback, "@react-native-async-storage/async-storage": false };
    // Paiements x402 du SDK Coinbase (non utilises ici, dependances optionnelles absentes).
    config.resolve.alias = {
      ...config.resolve.alias,
      "@x402/core/client": false,
      "@x402/evm": false,
      "@x402/evm/exact/client": false,
      "@x402/evm/upto/client": false,
      "@x402/svm/exact/client": false,
      // Privy : paiement par carte (Stripe), non utilise.
      "@stripe/stripe-js": false,
      "@farcaster/mini-app-solana": false,
    };
    return config;
  },
};

export default nextConfig;
