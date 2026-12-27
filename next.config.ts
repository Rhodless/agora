import type { NextConfig } from 'next';

const config: NextConfig = {
  // Un dossier de sortie à part permet de vérifier un build sans toucher à celui que sert `bun start`.
  distDir: process.env.AGORA_DIST ?? '.next',
  poweredByHeader: false,
  devIndicators: false,
  turbopack: { root: __dirname },
  experimental: { optimizePackageImports: ['@phosphor-icons/react', 'radix-ui', 'motion'] },
};

export default config;
