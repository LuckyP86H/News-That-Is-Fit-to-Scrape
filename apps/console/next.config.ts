import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Native / gRPC packages must stay out of the bundle: they are loaded by Node at
  // runtime on the server only (plan Step 5, Next.js watch-outs). '@newsroom/core'
  // joins them because its db entry imports better-sqlite3 and does Node filesystem
  // work; loaded by Node at runtime it behaves exactly as it does in the worker.
  serverExternalPackages: ['better-sqlite3', '@temporalio/client', '@newsroom/core', '@newsroom/core/db'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
