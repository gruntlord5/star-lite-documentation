// @ts-check
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import { durableObjects, r2 } from '@emdash-cms/cloudflare';
import { defineConfig } from 'astro/config';
import emdash from 'emdash/astro';
import { starLiteDocs, starLiteBlocks } from 'star-lite-docs';
import { discord } from './src/auth/discord.ts';

export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  integrations: [
    react(),
    starLiteDocs({
      title: 'My Docs',
      expressiveCode: {
        shiki: { engine: 'javascript' },
      },
    }),
    emdash({
      database: durableObjects({ binding: 'DOCS_DB', name: 'production' }),
      storage: r2({ binding: 'MEDIA' }),
      plugins: [starLiteBlocks()],
      authProviders: [discord()],
    }),
  ],
  devToolbar: { enabled: false },
});
