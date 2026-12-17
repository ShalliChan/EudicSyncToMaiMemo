import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Match @maimemo/memo-api 1.3.1's public OIDC client and resource requests.
// Keep refresh in memory: the CLI's own refresh writes a config file and drops
// returned refresh tokens, preventing our required rotation detection.
export const issuer = 'https://accounts.maimemo.com/oidc';
export const clientId = '6a2157c1fa31b7c875a8e4ba';
class SafeFailure extends Error {}
const fail = code => { throw new SafeFailure(code); };

const oauthErrors = new Set([
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client',
  'unsupported_grant_type', 'invalid_scope', 'access_denied', 'server_error',
  'temporarily_unavailable', 'invalid_token', 'insufficient_scope'
]);
// Whole-string allowlist: arbitrary provider text may contain unknown credentials,
// account identifiers or URLs. Redacting only known tokens is insufficient.
const safeDescriptions = new Set([
  'client authentication failed', 'invalid client', 'unknown client',
  'client not found', 'invalid client credentials', 'unauthorized client',
  'client is not allowed to use this grant type', 'grant type is restricted',
  'invalid grant', 'invalid refresh token', 'refresh token expired',
  'refresh token is invalid', 'refresh token is expired'
]);

function logRefreshFailure(error, refreshToken, log) {
  let source = 'unavailable', code, description;
  if (error?.code === 'OAUTH_RESPONSE_BODY_ERROR') {
    source = 'response_body';
    code = error.error;
    description = error.error_description;
  } else if (error?.code === 'OAUTH_WWW_AUTHENTICATE_CHALLENGE'
      && Array.isArray(error.cause) && error.cause.length === 1) {
    source = 'www_authenticate';
    code = error.cause[0]?.parameters?.error;
    description = error.cause[0]?.parameters?.error_description;
  }
  const response = error?.response ?? error?.cause;
  const status = response instanceof Response ? response.status : undefined;
  const safeCode = oauthErrors.has(code) && !code.includes(refreshToken) ? code : undefined;
  const safeDescription = typeof description === 'string'
    && safeDescriptions.has(description.toLowerCase().replace(/\.$/, ''))
    && !description.includes(refreshToken);
  // Never serialize the exception, cause, headers, response body or error_uri.
  log(`oauth_refresh_diagnostic=${JSON.stringify({
    source,
    http_status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    oauth_error: safeCode ?? null,
    oauth_error_state: code == null ? 'unavailable' : safeCode ? 'included' : 'withheld',
    error_description: safeDescription ? description : null,
    description_state: description == null ? 'unavailable' : safeDescription ? 'included' : 'withheld'
  })}`);
}

export function parseCredentials(json, now = Date.now() / 1000) {
  let config;
  try { config = JSON.parse(json); } catch { fail('credentials_invalid'); }
  const rt = config?.rt;
  if (typeof rt?.token !== 'string' || !rt.token || /\s/.test(rt.token)
      || !Number.isFinite(rt.expireAt)) fail('credentials_invalid');
  if (rt.expireAt <= now + 60) fail('refresh_expired_local');
  return { rt: { token: rt.token, expireAt: rt.expireAt } };
}

export function targetFromEnvironment(env = process.env) {
  const target = env.MAIMEMO_NOTEPAD_ID;
  if (typeof target !== 'string' || !/^np-[A-Za-z0-9_-]+$/.test(target)) fail('target_configuration_missing_or_invalid');
  if (env.MaiMemo__DefaultNotepadId && env.MaiMemo__DefaultNotepadId !== target) fail('target_configuration_mismatch');
  return target;
}

async function officialRefresh(rt) {
  const oidc = await import('openid-client');
  const config = await oidc.discovery(new URL(issuer), clientId);
  return oidc.refreshTokenGrant(config, rt);
}

// Only the OAuth token endpoint may receive POST (inside openid-client).
// Resource verification is a single GET. No notepad mutation or sync entry point exists.
export async function verify({ credentials, target, refresh = officialRefresh,
  fetchResource = fetch, log = console.log, mask = () => {} }) {
  const { rt } = parseCredentials(credentials);
  if (!/^np-[A-Za-z0-9_-]+$/.test(target)) fail('target_configuration_invalid');
  mask(rt.token);
  let tokens;
  try { tokens = await refresh(rt.token); }
  catch (error) {
    logRefreshFailure(error, rt.token, log);
    const code = error?.error;
    if (code === 'invalid_grant') fail('refresh_rejected_reauthorization_required');
    if (code === 'invalid_client' || code === 'unauthorized_client') fail('oauth_client_rejected');
    fail('refresh_failed_network_or_provider');
  }
  if (typeof tokens?.access_token !== 'string' || !tokens.access_token
      || /[\r\n]/.test(tokens.access_token)) fail('access_token_invalid');
  mask(tokens.access_token);
  if (tokens.refresh_token !== undefined) {
    if (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) fail('refresh_response_invalid');
    mask(tokens.refresh_token);
    if (tokens.refresh_token !== rt.token) fail('refresh_rotated_stop');
  }
  log('phase=refresh success=1 refresh_rotated=0');
  let response, body;
  try {
    response = await fetchResource(`https://open.maimemo.com/open/api/v1/memo/notepads/${encodeURIComponent(target)}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json', 'Content-Type': 'application/json' }
    });
    log(`phase=target_get http_status=${response.status}`);
    body = await response.json();
  } catch { fail('target_request_failed'); }
  if (!response.ok || body?.success === false || (body?.errors?.length ?? 0) > 0) {
    fail(response.status === 401 ? 'target_unauthorized' : 'target_api_rejected');
  }
  const notepad = body?.data?.notepad;
  if (notepad?.id !== target || notepad?.title !== '欧路词典同步（严格）'
      || typeof notepad?.content !== 'string') fail('target_identity_or_shape_mismatch');
  log('phase=target_get target_match=1 strict_target=1');
  log('verification_passed=1 sync_executed=0 credentials_persisted=0');
  return tokens.access_token;
}

export async function authorize(env = process.env, log = console.log) {
  const credentials = env.MAIMEMO_OIDC_CREDENTIALS;
  delete env.MAIMEMO_OIDC_CREDENTIALS;
  if (!credentials) fail('credentials_missing');
  const target = targetFromEnvironment(env);
  const mask = value => {
    if (env.GITHUB_ACTIONS === 'true') {
      log(`::add-mask::${value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`);
    }
  };
  return verify({ credentials, target, log, mask });
}

export function safeFailureCode(error) {
  return error instanceof SafeFailure ? error.message : 'internal_error';
}

// Preserve the read-only entry point: never expose the returned token as output.
export async function main(env = process.env, log = console.log) {
  await authorize(env, log);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv.length === 3 && process.argv[2] === '--check-config'
    ? async () => { targetFromEnvironment(); console.log('target_configuration_valid=1'); } : main;
  action().catch(error => {
    console.error(`oauth_verification_failed=${safeFailureCode(error)}`);
    process.exitCode = 1;
  });
}
