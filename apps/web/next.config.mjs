/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.KOREACRM_NEXT_DIST_DIR ? { distDir: process.env.KOREACRM_NEXT_DIST_DIR } : {}),
  async headers() {
    return ['/pos', '/pos/index.html'].map(source => ({ source, headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }] }));
  },
  async rewrites() {
    const apiTarget = process.env.KOREACRM_API_PROXY_TARGET;
    return [
      { source: '/pos', destination: '/pos/index.html' },
      ...(apiTarget ? [{ source: '/api/:path*', destination: `${apiTarget}/:path*` }] : []),
    ];
  },
};

export default nextConfig;
