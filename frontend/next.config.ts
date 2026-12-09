import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Produces a minimal self-contained server bundle for Docker
  output: 'standalone',

  // Nginx already handles gzip — disable Next.js built-in compression to avoid double-compressing
  compress: false,

  experimental: {
    // Tree-shake large icon/chart libraries — only bundle what's actually imported
    optimizePackageImports: ['lucide-react', 'recharts', 'date-fns'],
  },

  // Proxy API requests and WebSocket upgrades to the backend service.
  // BACKEND_URL is resolved at build time and baked into the route manifest.
  // To change the backend URL, rebuild the Docker image.
  async rewrites() {
    const backendUrl = process.env.BACKEND_URL ?? 'http://127.0.0.1:4000';
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: '/ws',
        destination: `${backendUrl}/ws`,
      },
    ];
  },
};

export default nextConfig;
