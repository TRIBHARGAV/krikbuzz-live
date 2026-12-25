import type { NextConfig } from 'next';

const apiProxyTarget =
  process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  transpilePackages: ['@krikbuzz/shared'],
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
