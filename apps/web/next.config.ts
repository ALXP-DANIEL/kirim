import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

export default {
  transpilePackages: ['@kirim/api', '@kirim/fake-lhdn'],
  serverExternalPackages: ['@nestjs/common', '@nestjs/core', '@nestjs/platform-express', 'pg', 'reflect-metadata'],
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  poweredByHeader: false,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
      ],
    },
  ],
} satisfies NextConfig
