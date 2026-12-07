import test from 'node:test';
import assert from 'node:assert/strict';
import app from './index';
import {
  getValueByPath,
  interpolateVariables,
  parseSetCookieHeaders,
} from './runnerEngine';
import { validateTargetUrl } from './ssrfGuard';

test('interpolateVariables resolves template placeholders', () => {
  const out = interpolateVariables(
    'https://api.example.com/users/{{ userId }}/orders/{{orderId}}',
    { userId: '42', orderId: 'ord-9' }
  );
  assert.equal(out, 'https://api.example.com/users/42/orders/ord-9');
});

test('getValueByPath resolves nested paths and array indices', () => {
  const payload = {
    data: {
      auth: {
        tokens: [{ value: 'a' }, { value: 'tok_123' }],
      },
    },
  };
  assert.equal(getValueByPath(payload, '$.data.auth.tokens[1].value'), 'tok_123');
});

test('parseSetCookieHeaders preserves commas inside Expires attributes', () => {
  const headers = new Headers();
  headers.append(
    'set-cookie',
    'sid=abc123; Path=/; Expires=Mon, 07 Dec 2026 12:00:00 GMT; HttpOnly'
  );
  headers.append('set-cookie', 'csrf=xyz789; Path=/; SameSite=Lax');

  const cookies = parseSetCookieHeaders(headers);
  assert.deepEqual(cookies, { sid: 'abc123', csrf: 'xyz789' });
});

test('validateTargetUrl blocks SSRF private/loopback/metadata targets by default', () => {
  assert.equal(validateTargetUrl('http://localhost:3000/test').ok, false);
  assert.equal(validateTargetUrl('http://127.0.0.1:8080').ok, false);
  assert.equal(validateTargetUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateTargetUrl('http://192.168.1.10/api').ok, false);
  assert.equal(validateTargetUrl('http://[::1]:3000').ok, false);
  assert.equal(validateTargetUrl('file:///etc/passwd').ok, false);
  assert.equal(validateTargetUrl('https://api.github.com/zen').ok, true);
});

test('Hono app /health and /api/execute-step validation', async () => {
  const healthRes = await app.request('/health');
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as { status: string; stateless: boolean };
  assert.equal(healthJson.status, 'healthy');
  assert.equal(healthJson.stateless, true);

  const invalidRes = await app.request('/api/execute-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(invalidRes.status, 400);

  const blockedRes = await app.request('/api/execute-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      step: { stepId: '1', name: 'SSRF', url: 'http://127.0.0.1:3000', method: 'GET' },
    }),
  });
  assert.equal(blockedRes.status, 200);
  const blockedJson = (await blockedRes.json()) as { result: { status: string; errorMessage: string } };
  assert.equal(blockedJson.result.status, 'error');
  assert.match(blockedJson.result.errorMessage, /Blocked private network target/i);
});
