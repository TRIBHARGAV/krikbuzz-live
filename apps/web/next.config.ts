import path from 'node:path';
import type { NextConfig } from 'next';

const rawProxyTarget =
  process.env.API_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  'http://localhost:4000';
const apiProxyTarget = rawProxyTarget.replace(/\/+$/, '');
const monorepoRoot = path.resolve(__dirname, '../..');

const nextConfig: NextConfig = {
  transpilePackages: ['@krikbuzz/shared'],
  outputFileTracingRoot: monorepoRoot,
  turbopack: {
    root: monorepoRoot,
  },
  async rewrites() {
    /*
     * Development & HTTP-only rewrite for relative `/api/*` calls.
     * Note: Next.js HTTP rewrites do NOT automatically proxy WebSocket (`Upgrade`)
     * connections. In production, a reverse proxy (Nginx / Caddy / ALB) must route
     * `/api/*` HTTP traffic and `/ws` WebSocket upgrades directly to the Express server.
     */
    return [
      {
        source: '/api/:path*',
        destination: `${apiProxyTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
