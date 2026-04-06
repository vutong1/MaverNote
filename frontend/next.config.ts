import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Produces a minimal self-contained server bundle for Docker
  output: 'standalone',

  // Proxy all /api/* requests to the backend service.
  // BACKEND_URL is a server-side runtime variable (never baked into the
  // browser bundle), so changing it only requires a container restart.
  async rewrites() {
    const backendUrl = process.env.BACKEND_URL ?? 'http://localhost:4000';
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
