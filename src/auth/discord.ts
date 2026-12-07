/**
 * Native Discord OAuth provider for emdash 0.29 (no patches).
 *
 * Registered via `authProviders: [discord()]` in astro.config.mjs. emdash injects
 * the `routes` as Astro endpoints at build time and adds `publicRoutes` to the
 * auth-bypass set so login/callback work for logged-out users. `adminEntry`
 * supplies the "Continue with Discord" button on the login page.
 *
 * All server logic lives in the injected route modules + discord-provider.ts,
 * using only emdash's public exports — see discord-provider.ts for why a custom
 * provider is needed and how config resolves.
 */
import { fileURLToPath } from 'node:url';
import type { AuthProviderDescriptor } from 'emdash';
import { DISCORD_CALLBACK_PATH, DISCORD_LOGIN_PATH } from './discord-provider';

export function discord(): AuthProviderDescriptor {
  return {
    id: 'discord',
    label: 'Discord',
    adminEntry: fileURLToPath(new URL('./discord-admin.tsx', import.meta.url)),
    routes: [
      {
        pattern: DISCORD_LOGIN_PATH,
        entrypoint: fileURLToPath(new URL('./discord-login.ts', import.meta.url)),
      },
      {
        pattern: DISCORD_CALLBACK_PATH,
        entrypoint: fileURLToPath(new URL('./discord-callback.ts', import.meta.url)),
      },
    ],
    // Both endpoints must be reachable without an existing session.
    publicRoutes: [DISCORD_LOGIN_PATH, DISCORD_CALLBACK_PATH],
  };
}
