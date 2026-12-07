/**
 * Shared Discord OAuth logic for the native emdash auth provider.
 *
 * emdash 0.29 ships only github/google OAuth built in, and its high-level
 * `createAuthorizationUrl`/`handleOAuthCallback` are hardcoded to those two. So
 * we implement Discord as a fully native provider using only emdash's PUBLIC
 * primitives (`findOrCreateOAuthUser`, `OptionsRepository`, `getPublicOrigin`,
 * `finalizeSetup`) plus the descriptor's `routes` injection — no patches. This
 * module holds the pieces both injected routes share.
 *
 * Config resolves from env first (headless/Dokploy), with optional overrides in
 * the `options` table (admin-editable, matching the prior patched behavior):
 *   EMDASH_OAUTH_DISCORD_CLIENT_ID     | DISCORD_CLIENT_ID
 *   EMDASH_OAUTH_DISCORD_CLIENT_SECRET | DISCORD_CLIENT_SECRET
 *   EMDASH_OAUTH_DISCORD_GUILD_ID      | DISCORD_GUILD_ID   (or option `site:discordGuildId`)
 *   default role via option `site:discordDefaultRole` (role level) else CONTRIBUTOR
 */
import { Role } from '@emdash-cms/auth';
import type { OAuthProfile, RoleLevel } from '@emdash-cms/auth';
import { OptionsRepository } from 'emdash/api/route-utils';

/** Path prefix for this provider's injected routes (login + callback). */
export const DISCORD_LOGIN_PATH = '/_emdash/api/auth/discord';
export const DISCORD_CALLBACK_PATH = '/_emdash/api/auth/discord/callback';

/** Cookie that carries the OAuth `state` between login and callback (CSRF). */
export const STATE_COOKIE = 'emdash_discord_oauth_state';

export const DISCORD_AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
export const DISCORD_TOKEN_URL = 'https://discord.com/api/oauth2/token';
export const DISCORD_USERINFO_URL = 'https://discord.com/api/users/@me';
export const DISCORD_GUILDS_URL = 'https://discord.com/api/users/@me/guilds';
/** identify+email for the profile, guilds for the membership gate. */
export const DISCORD_SCOPES = ['identify', 'email', 'guilds'];

function env(...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = process.env[k];
    if (typeof v === 'string' && v) return v;
  }
  return undefined;
}

export interface DiscordCredentials {
  clientId: string;
  clientSecret: string;
}

/** Client id/secret from env, or null when Discord isn't configured. */
export function discordCredentials(): DiscordCredentials | null {
  const clientId = env('EMDASH_OAUTH_DISCORD_CLIENT_ID', 'DISCORD_CLIENT_ID');
  const clientSecret = env('EMDASH_OAUTH_DISCORD_CLIENT_SECRET', 'DISCORD_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/** The guild that gates signup/login, from env or the `site:discordGuildId` option. */
export async function resolveGuildId(db: any): Promise<string | undefined> {
  const fromEnv = env('EMDASH_OAUTH_DISCORD_GUILD_ID', 'DISCORD_GUILD_ID');
  if (fromEnv) return fromEnv;
  try {
    const opt = await new OptionsRepository(db).get('site:discordGuildId');
    const v = opt == null ? '' : String(opt).trim();
    return v || undefined;
  } catch {
    return undefined;
  }
}

const ROLE_BY_LEVEL: Record<number, RoleLevel> = {
  50: Role.ADMIN,
  40: Role.EDITOR,
  30: Role.AUTHOR,
  20: Role.CONTRIBUTOR,
  10: Role.SUBSCRIBER,
};

/** Default role for a newly-signed-up guild member (option override, else CONTRIBUTOR). */
export async function resolveDefaultRole(db: any): Promise<RoleLevel> {
  try {
    const opt = await new OptionsRepository(db).get('site:discordDefaultRole');
    const level = Number(opt);
    if (ROLE_BY_LEVEL[level]) return ROLE_BY_LEVEL[level];
  } catch {
    /* fall through to default */
  }
  return Role.CONTRIBUTOR;
}

const discordUserFields = ['id', 'username', 'global_name', 'email', 'verified', 'avatar'] as const;

/** Map Discord's `/users/@me` response to emdash's OAuthProfile. */
export function parseDiscordProfile(data: unknown): OAuthProfile {
  const u = (data ?? {}) as Record<string, unknown>;
  for (const f of discordUserFields) void f; // documents the shape we read
  const id = String(u.id ?? '');
  if (!id) throw new Error('Discord profile missing id');
  const username = typeof u.username === 'string' ? u.username : '';
  const globalName = typeof u.global_name === 'string' ? u.global_name : '';
  const avatar = typeof u.avatar === 'string' ? u.avatar : null;
  return {
    id,
    email: typeof u.email === 'string' ? u.email : '',
    name: globalName || username || null,
    avatarUrl: avatar ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.png` : null,
    emailVerified: u.verified === true,
  };
}

/** True if the access token's user is a member of `guildId`. */
export async function isGuildMember(accessToken: string, guildId: string): Promise<boolean> {
  const res = await fetch(DISCORD_GUILDS_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'EmDash-CMS' },
  });
  if (!res.ok) return false;
  const guilds = (await res.json()) as Array<{ id?: unknown }>;
  return Array.isArray(guilds) && guilds.some((g) => String(g?.id) === guildId);
}

/** Exchange an authorization code for tokens. Returns the access token. */
export async function exchangeCode(
  creds: DiscordCredentials,
  code: string,
  redirectUri: string,
): Promise<string> {
  const body = new URLSearchParams({
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  const res = await fetch(DISCORD_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`token exchange failed: HTTP ${res.status}`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error('token exchange returned no access_token');
  return json.access_token;
}

/** Fetch the Discord user profile with an access token. */
export async function fetchProfile(accessToken: string): Promise<OAuthProfile> {
  const res = await fetch(DISCORD_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'EmDash-CMS' },
  });
  if (!res.ok) throw new Error(`profile fetch failed: HTTP ${res.status}`);
  return parseDiscordProfile(await res.json());
}

/** The callback redirect_uri — must match Discord app config + the login route. */
export function callbackUrl(origin: string): string {
  return `${origin}${DISCORD_CALLBACK_PATH}`;
}
