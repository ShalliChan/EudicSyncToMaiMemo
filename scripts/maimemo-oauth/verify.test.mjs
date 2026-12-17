import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCredentials, targetFromEnvironment, verify } from './verify.mjs';
import { Configuration, customFetch, refreshTokenGrant } from 'openid-client';
import { runSync, runDiagnostics } from './run-sync.mjs';

const rt = 'private-refresh-fixture';
const at = 'private-access-fixture';
const target = 'np-private-fixture';
const credentials = JSON.stringify({ rt: { token: rt, expireAt: 4102444800 } });
const body = { data: { notepad: { id: target, title: '欧路词典同步（严格）', content: '# 欧路词典同步\nPRIVATE-BODY' } } };

async function scenario({ tokens = { access_token: at }, refreshError, fetchError,
  responseBody = body, status = 200, input = credentials, refreshMock } = {}) {
  const logs = [], masks = [], calls = [];
  let failure;
  try {
    await verify({ credentials: input, target, log: line => logs.push(line), mask: value => masks.push(value),
      refresh: async value => {
        assert.equal(value, rt);
        calls.push('refresh');
        if (refreshMock) return refreshMock(value);
        if (refreshError) throw refreshError;
        return tokens;
      },
      fetchResource: async (url, options) => {
        calls.push('get');
        assert.equal(url, `https://open.maimemo.com/open/api/v1/memo/notepads/${target}`);
        assert.equal(options.method, 'GET');
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers.Authorization, `Bearer ${at}`);
        assert.equal(options.headers['Content-Type'], 'application/json');
        assert.equal(options.body, undefined);
        if (fetchError) throw fetchError;
        return { ok: status === 200, status, json: async () => responseBody };
      }
    });
  } catch (error) { failure = error; }
  for (const secret of [rt, at, target, 'PRIVATE-BODY', 'raw-secret-in-error']) {
    assert.ok(!logs.join('\n').includes(secret));
  }
  return { logs, masks, calls, failure };
}

test('two independent invocations refresh the same original credential and GET only', async () => {
  for (let i = 0; i < 2; i++) {
    const result = await scenario();
    assert.equal(result.failure, undefined);
    assert.deepEqual(result.calls, ['refresh', 'get']);
    assert.deepEqual(result.masks, [rt, at]);
    assert.ok(result.logs.includes('verification_passed=1 sync_executed=0 credentials_persisted=0'));
  }
});

// Exercise the installed library's real exception shapes with an in-memory HTTP
// transport. No credentials or requests leave this process.
function providerRefresh(body, status = 400, headers = { 'content-type': 'application/json' }) {
  const config = new Configuration({
    issuer: 'https://provider.invalid', token_endpoint: 'https://provider.invalid/token'
  }, 'test-client');
  config[customFetch] = async () => new Response(body, { status, headers });
  return value => refreshTokenGrant(config, value);
}

function diagnostic(result) {
  const lines = result.logs.filter(line => line.startsWith('oauth_refresh_diagnostic='));
  assert.equal(lines.length, 1);
  return JSON.parse(lines[0].slice('oauth_refresh_diagnostic='.length));
}

test('real OAuth response errors preserve server code, HTTP status and approved description', async () => {
  for (const [error, status, failure] of [
    ['invalid_client', 401, 'oauth_client_rejected'],
    ['unauthorized_client', 400, 'oauth_client_rejected'],
    ['invalid_grant', 400, 'refresh_rejected_reauthorization_required']
  ]) {
    const result = await scenario({ refreshMock: providerRefresh(JSON.stringify({
      error, error_description: 'Client authentication failed.',
      access_token: at, refresh_token: rt, error_uri: `https://private.invalid/${rt}`
    }), status) });
    assert.equal(result.failure.message, failure);
    assert.deepEqual(result.calls, ['refresh']);
    assert.deepEqual(diagnostic(result), {
      source: 'response_body', http_status: status, oauth_error: error,
      oauth_error_state: 'included', error_description: 'Client authentication failed.',
      description_state: 'included'
    });
  }
});

test('untrusted descriptions and nonstandard error values are withheld in full', async () => {
  for (const value of [rt, at, 'unrecognized-secret', 'person@example.com',
    `https://example.com/?token=${rt}`, encodeURIComponent('secret/token'),
    'Client authentication failed.\n::warning::injected', 'x'.repeat(10000),
    { token: rt }, ['invalid client']]) {
    const result = await scenario({ refreshMock: providerRefresh(JSON.stringify({
      error: typeof value === 'string' ? value : 'unrecognized-secret', error_description: value
    })) });
    const info = diagnostic(result);
    assert.equal(info.oauth_error, null);
    assert.equal(info.oauth_error_state, 'withheld');
    assert.equal(info.error_description, null);
    assert.equal(info.description_state, 'withheld');
    assert.equal(result.failure.message, 'refresh_failed_network_or_provider');
    assert.deepEqual(result.calls, ['refresh']);
    assert.ok(result.logs.join('').length < 400);
  }
});

test('missing descriptions, network failures and non-JSON responses remain explicit', async () => {
  const missing = await scenario({ refreshMock: providerRefresh('{"error":"invalid_client"}') });
  assert.equal(diagnostic(missing).description_state, 'unavailable');
  const network = await scenario({ refreshError: new Error(`Bearer ${at}`) });
  assert.equal(diagnostic(network).http_status, null);
  assert.equal(diagnostic(network).oauth_error, null);
  const html = await scenario({ refreshMock: providerRefresh(`<html>${rt}</html>`, 503,
    { 'content-type': 'text/html' }) });
  assert.equal(diagnostic(html).http_status, 503);
  assert.equal(diagnostic(html).oauth_error, null);
  assert.equal(html.failure.message, 'refresh_failed_network_or_provider');
});

test('WWW-Authenticate errors report their source without exposing the header', async () => {
  const result = await scenario({ refreshMock: providerRefresh('', 401, {
    'www-authenticate': `Bearer error="invalid_token", error_description="Invalid refresh token", realm="${rt}"`
  }) });
  assert.equal(diagnostic(result).source, 'www_authenticate');
  assert.equal(diagnostic(result).oauth_error, 'invalid_token');
  assert.equal(diagnostic(result).http_status, 401);
  assert.equal(diagnostic(result).error_description, 'Invalid refresh token');
  assert.equal(result.failure.message, 'refresh_failed_network_or_provider');
});

test('both launchers stop after a diagnosed provider rejection', async () => {
  for (const run of [runSync, runDiagnostics]) {
    const logs = [];
    await assert.rejects(run({
      env: { MAIMEMO_OAUTH_SYNC_CONFIRMED: 'true', MAIMEMO_NOTEPAD_ID: target,
        MaiMemo__DefaultNotepadId: target },
      getToken: () => verify({ credentials, target, log: line => logs.push(line),
        refresh: providerRefresh('{"error":"invalid_client"}', 401),
        fetchResource: () => assert.fail('resource request after rejected refresh') }),
      launch: () => assert.fail('child process after rejected refresh')
    }), /oauth_client_rejected/);
    assert.equal(diagnostic({ logs }).oauth_error, 'invalid_client');
  }
});
test('unchanged refresh token in response is allowed', async () => {
  assert.equal((await scenario({ tokens: { access_token: at, refresh_token: rt } })).failure, undefined);
});
test('rotated refresh token stops before any resource request', async () => {
  const result = await scenario({ tokens: { access_token: at, refresh_token: 'rotated-private-fixture' } });
  assert.equal(result.failure.message, 'refresh_rotated_stop');
  assert.deepEqual(result.calls, ['refresh']);
  assert.ok(result.masks.includes('rotated-private-fixture'));
});
test('invalid grant requires reauthorization without exposing response', async () => {
  const result = await scenario({ refreshError: { error: 'invalid_grant', error_description: 'raw-secret-in-error' } });
  assert.equal(result.failure.message, 'refresh_rejected_reauthorization_required');
  assert.deepEqual(result.calls, ['refresh']);
});
test('network errors are not labeled expired', async () => {
  const result = await scenario({ refreshError: new Error('raw-secret-in-error') });
  assert.equal(result.failure.message, 'refresh_failed_network_or_provider');
});
test('client rejection is separate from user expiry', async () => {
  for (const error of ['invalid_client', 'unauthorized_client']) {
    const result = await scenario({ refreshError: { error, error_description: 'raw-secret-in-error' } });
    assert.equal(result.failure.message, 'oauth_client_rejected');
    assert.deepEqual(result.calls, ['refresh']);
  }
});
test('expired and malformed credentials never reach network', async () => {
  for (const input of ['{', '{}', JSON.stringify({ rt: { token: rt, expireAt: 1 } }), JSON.stringify({ rt: { token: rt, expireAt: '4102444800' } })]) {
    const result = await scenario({ input });
    assert.ok(result.failure);
    assert.deepEqual(result.calls, []);
  }
});
test('import shape drops fixed token and access token', () => {
  const value = parseCredentials(JSON.stringify({ rt: { token: rt, expireAt: 4102444800 }, apiToken: 'old', at: { token: at } }));
  assert.deepEqual(Object.keys(value), ['rt']);
});
test('missing/invalid access token or malformed refresh token stops', async () => {
  for (const tokens of [{}, { access_token: 'bad\nheader' }, { access_token: at, refresh_token: '' }]) {
    const result = await scenario({ tokens });
    assert.ok(result.failure);
    assert.deepEqual(result.calls, ['refresh']);
  }
});
test('401 and API business errors fail verification', async () => {
  assert.equal((await scenario({ status: 401 })).failure.message, 'target_unauthorized');
  assert.equal((await scenario({ responseBody: { success: false } })).failure.message, 'target_api_rejected');
  assert.equal((await scenario({ responseBody: { errors: [{}] } })).failure.message, 'target_api_rejected');
});
test('wrong identity/title or missing content cannot pass', async () => {
  for (const notepad of [{ ...body.data.notepad, id: 'np-wrong' }, { ...body.data.notepad, title: 'old notebook' }, { id: target, title: body.data.notepad.title }]) {
    assert.equal((await scenario({ responseBody: { data: { notepad } } })).failure.message, 'target_identity_or_shape_mismatch');
  }
});
test('resource network errors are sanitized', async () => {
  assert.equal((await scenario({ fetchError: new Error('raw-secret-in-error') })).failure.message, 'target_request_failed');
});
test('repository variable is mandatory and legacy mismatches fail closed', () => {
  assert.equal(targetFromEnvironment({ MAIMEMO_NOTEPAD_ID: target }), target);
  for (const env of [{}, { MAIMEMO_NOTEPAD_ID: '123' }, { MAIMEMO_NOTEPAD_ID: 'np-bad id' },
    { MAIMEMO_NOTEPAD_ID: target, MaiMemo__DefaultNotepadId: 'np-other' }]) assert.throws(() => targetFromEnvironment(env));
});
test('verification workflow requires preflight then two sequential jobs without credential outputs/artifacts', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/maimemo-oauth-verify.yml', import.meta.url), 'utf8');
  assert.match(yaml, /needs: first-runner/);
  assert.match(yaml, /needs: preflight/);
  assert.equal((yaml.match(/runs-on: ubuntu-latest/g) ?? []).length, 3);
  assert.equal((yaml.match(/secrets\.MAIMEMO_OIDC_CREDENTIALS/g) ?? []).length, 3);
  assert.ok(!/upload-artifact|GITHUB_OUTPUT|GITHUB_ENV|sync-once|schedule:/.test(yaml));
  for (const file of ['sync.yml', 'maimemo-diagnostics.yml', 'prepare-strict-notepad.yml', 'maimemo-oauth-verify.yml']) {
    const value = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8');
    assert.match(value, /group: maimemo-user-authorization/);
    assert.match(value, /cancel-in-progress: false/);
  }
});

test('published official CLI 1.3.1 matches refresh client, endpoint and Bearer format', () => {
  const base = new URL('./node_modules/@maimemo/memo-api/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', base), 'utf8'));
  assert.equal(pkg.version, '1.3.1');
  const oidc = readFileSync(new URL('dist/lib/oidc.js', base), 'utf8');
  assert.match(oidc, /6a2157c1fa31b7c875a8e4ba/);
  assert.match(oidc, /https:\/\/accounts\.maimemo\.com\/oidc/);
  assert.match(oidc, /client\.refreshTokenGrant\(oidcConfig, rt\)/);
  const notepad = readFileSync(new URL('dist/commands/notepad.js', base), 'utf8');
  assert.ok(notepad.includes('`/api/v1/memo/notepads/${argv.id}`'));
  const client = readFileSync(new URL('dist/client.js', base), 'utf8');
  assert.ok(client.includes('https://open.maimemo.com/open/'));
  assert.ok(client.includes('Authorization: `Bearer ${token}`'));
  assert.ok(client.includes('"Content-Type": "application/json"'));
});
