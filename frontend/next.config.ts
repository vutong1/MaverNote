import type { NextConfig } from "next";
// @ts-ignore — next-pwa doesn't ship types for the CJS entry
const withPWA = require('next-pwa')({
  dest: 'public',
  disable: process.env.NODE_ENV === 'development',
  register: true,
  skipWaiting: true,
});

const nextConfig: NextConfig = {
  // Produces a minimal self-contained server bundle for Docker
  output: 'standalone',

  // Proxy all /api/* requests to the backend service.
  // BACKEND_URL is resolved at build time and baked into the route manifest.
  // To change the backend URL, rebuild the Docker image.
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

export default withPWA(nextConfig);
