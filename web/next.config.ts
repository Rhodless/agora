import type { NextConfig } from 'next';

/** The app is exported as static files, embedded in the Rust binary and routed in the browser (src/lib/router.tsx). */
// In development Next serves the app itself and hands the API to the Rust server (`just dev`).
const dev = process.env.NODE_ENV === 'development';
const config: NextConfig = {
  ...(dev
    ? {
        rewrites: async () => ({
          beforeFiles: [
            { source: '/api/:path*', destination: `${process.env.AGORA_API ?? 'http://127.0.0.1:3400'}/api/:path*` },
            { source: '/:path((?!_next|api)[^.]*)', destination: '/' },
          ],
          afterFiles: [],
          fallback: [],
        }),
      }
    : { output: 'export' as const }),
  images: { unoptimized: true },
  devIndicators: false,
  // `next dev` would write its own AGENTS.md and CLAUDE.md here; ours are at the root.
  agentRules: false,
  turbopack: { root: __dirname },
  experimental: { optimizePackageImports: ['@phosphor-icons/react', 'radix-ui', 'motion'] },
};

export default config;
