/**
 * Discord OAuth login initiation (injected route: DISCORD_LOGIN_PATH).
 *
 * Mirrors emdash's built-in oauth/[provider] route, but for Discord and without
 * the github/google-locked `createAuthorizationUrl`: we build the authorize URL
 * ourselves and carry the CSRF `state` in an httpOnly cookie (verified by the
 * callback) instead of emdash's internal DB-backed state store.
 */
import type { APIContext } from 'astro';
import { getPublicOrigin } from 'emdash/api/route-utils';
import {
  DISCORD_AUTHORIZE_URL,
  DISCORD_LOGIN_PATH,
  DISCORD_SCOPES,
  STATE_COOKIE,
  callbackUrl,
  discordCredentials,
} from './discord-provider';

export const prerender = false;

const loginError = (redirect: APIContext['redirect'], code: string, message: string) =>
  redirect(`/_emdash/admin/login?error=${code}&message=${encodeURIComponent(message)}`);

export async function GET({ request, locals, redirect, cookies }: APIContext) {
  const { emdash } = locals as any;
  const creds = discordCredentials();
  if (!creds) {
    return loginError(
      redirect,
      'provider_not_configured',
      'Discord OAuth is not configured. Set EMDASH_OAUTH_DISCORD_CLIENT_ID and EMDASH_OAUTH_DISCORD_CLIENT_SECRET.',
    );
  }
  if (!emdash?.db) return loginError(redirect, 'server_error', 'Database not configured');

  try {
    const url = new URL(request.url);
    const origin = getPublicOrigin(url, emdash?.config);
    const state = crypto.randomUUID();

    // httpOnly + Lax so it survives the top-level redirect back from Discord
    // but isn't readable by JS. Scoped to this provider's routes.
    cookies.set(STATE_COOKIE, state, {
      httpOnly: true,
      secure: origin.startsWith('https:'),
      sameSite: 'lax',
      path: DISCORD_LOGIN_PATH,
      maxAge: 600,
    });

    const authorizeUrl = new URL(DISCORD_AUTHORIZE_URL);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', creds.clientId);
    authorizeUrl.searchParams.set('scope', DISCORD_SCOPES.join(' '));
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('redirect_uri', callbackUrl(origin));
    authorizeUrl.searchParams.set('prompt', 'none');
    return redirect(authorizeUrl.toString());
  } catch (error) {
    console.error('[discord-oauth] initiation error:', error);
    return loginError(redirect, 'oauth_error', 'Failed to start Discord login. Please try again.');
  }
}
