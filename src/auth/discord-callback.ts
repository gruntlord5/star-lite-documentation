/**
 * Discord OAuth callback (injected route: DISCORD_CALLBACK_PATH).
 *
 * Replicates what emdash's built-in oauth/[provider]/callback does — token
 * exchange, profile, first-user setup, user creation, session — but for Discord
 * and via public primitives only (`findOrCreateOAuthUser`, `createKyselyAdapter`,
 * the first-admin helpers, `finalizeSetup`, `OptionsRepository`, `getPublicOrigin`). Guild membership is
 * the signup/login gate: with a guild configured, only members may proceed.
 */
import type { APIContext } from 'astro';
import { OAuthError, Role, findOrCreateOAuthUser, type CanSelfSignup } from '@emdash-cms/auth';
import { createKyselyAdapter } from '@emdash-cms/auth/adapters/kysely';
import {
  OptionsRepository,
  clearFirstAdminClaim,
  createFirstAdmin,
  finalizeSetup,
  findClaimedFirstAdmin,
  getPublicOrigin,
} from 'emdash/api/route-utils';
import {
  STATE_COOKIE,
  callbackUrl,
  discordCredentials,
  exchangeCode,
  fetchProfile,
  isGuildMember,
  resolveDefaultRole,
  resolveGuildId,
} from './discord-provider';

export const prerender = false;

const loginError = (redirect: APIContext['redirect'], code: string, message: string) =>
  redirect(`/_emdash/admin/login?error=${code}&message=${encodeURIComponent(message)}`);

export async function GET(context: APIContext) {
  const { request, locals, redirect, cookies } = context;
  const session = (context as any).session;
  const { emdash } = locals as any;
  if (!emdash?.db) return loginError(redirect, 'server_error', 'Database not configured');

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');
  if (oauthError) {
    const message = url.searchParams.get('error_description') || oauthError;
    return loginError(redirect, 'oauth_denied', message);
  }
  if (!code || !state)
    return loginError(redirect, 'invalid_callback', 'Missing code or state parameter');

  // CSRF: the state must match the httpOnly cookie set at login. Clear it either way.
  const cookieState = cookies.get(STATE_COOKIE)?.value;
  cookies.delete(STATE_COOKIE, { path: '/_emdash/api/auth/discord' });
  if (!cookieState || cookieState !== state) {
    return loginError(
      redirect,
      'invalid_state',
      'Login session expired or invalid. Please try again.',
    );
  }

  const creds = discordCredentials();
  if (!creds)
    return loginError(redirect, 'provider_not_configured', 'Discord OAuth is not configured');

  try {
    const origin = getPublicOrigin(url, emdash?.config);
    const accessToken = await exchangeCode(creds, code, callbackUrl(origin));

    // Guild gate — applies to new AND returning users when a guild is set.
    const guildId = await resolveGuildId(emdash.db);
    if (guildId && !(await isGuildMember(accessToken, guildId))) {
      return loginError(
        redirect,
        'signup_not_allowed',
        'You must be a member of the required Discord server.',
      );
    }

    const profile = await fetchProfile(accessToken);
    if (!profile.email) {
      return loginError(
        redirect,
        'no_email',
        'Your Discord account has no email address. Add and verify one, then retry.',
      );
    }

    const adapter = createKyselyAdapter(emdash.db);
    const options = new OptionsRepository(emdash.db);
    const setupComplete = await options.get('emdash:setup_complete');
    const isFirstUser = setupComplete !== true && setupComplete !== 'true';
    const defaultRole = await resolveDefaultRole(emdash.db);

    // Guild membership already gated entry; the first user bootstraps as ADMIN,
    // everyone else signs up at the configured default role. createFirstAdmin
    // inserts only while `users` is empty, so concurrent first logins yield one admin.
    const canSelfSignup: CanSelfSignup = async () =>
      isFirstUser
        ? {
            allowed: true,
            role: Role.ADMIN,
            createUser: async (newUser, account) => {
              const admin = await createFirstAdmin(emdash.db, {
                email: newUser.email,
                name: newUser.name ?? null,
                avatarUrl: newUser.avatarUrl,
                emailVerified: newUser.emailVerified,
                claim: account,
              });
              const adminId = admin?.id ?? (await findClaimedFirstAdmin(emdash.db, account));
              return adminId ? adapter.getUserById(adminId) : null;
            },
          }
        : { allowed: true, role: defaultRole };

    const user = await findOrCreateOAuthUser(adapter, 'discord', profile, canSelfSignup);

    if (isFirstUser) {
      await clearFirstAdminClaim(emdash.db, user.id);
      await finalizeSetup(emdash.db);
      console.log(`[discord-oauth] setup complete: first admin via Discord (${user.email})`);
    }

    if (!session) return loginError(redirect, 'server_error', 'Session unavailable');
    // A fresh session id, so a pre-login session id never becomes a signed-in one.
    await emdash.db
      .updateTable('users')
      .set({ last_login_at: new Date().toISOString() })
      .where('id', '=', user.id)
      .execute();
    await session.regenerate();
    session.set('user', { id: user.id });
    return redirect('/_emdash/admin');
  } catch (err) {
    console.error('[discord-oauth] callback error:', err);
    if (err instanceof OAuthError) {
      return loginError(redirect, err.code, 'Authentication failed. Please try again.');
    }
    return loginError(redirect, 'oauth_error', 'Authentication failed. Please try again.');
  }
}
