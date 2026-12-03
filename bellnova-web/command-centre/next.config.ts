import path from 'node:path';
import type { NextConfig } from 'next';

const apiOrigin = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';
const wsOrigin = apiOrigin.replace(/^http/, 'ws');

const isDev = process.env.NODE_ENV !== 'production';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    // Next.js needs inline hydration scripts (and eval in development); a nonce-based policy is a follow-up.
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      `connect-src 'self' ${apiOrigin} ${wsOrigin}`,
      "img-src 'self' data: blob:",
      "style-src 'self' 'unsafe-inline'",
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  // The shared packages ship TypeScript source from bellnova-web/packages (design system, session transport).
  transpilePackages: ['@bellnova/ui', '@bellnova/web-session'],
  turbopack: {
    // Lets the bundler read the shared package that sits next to this app.
    root: path.join(__dirname, '..'),
    // One copy of React only: the shared package has its own for Storybook.
    resolveAlias: {
      react: './command-centre/node_modules/react',
      'react-dom': './command-centre/node_modules/react-dom',
    },
  },
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
