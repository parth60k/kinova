import assert from 'node:assert';
import { createServer, type Server } from 'node:http';

// Polyfill environment variables for Node.js test execution before importing web modules
process.env.VITE_SUPABASE_URL = 'https://test.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-min-length-for-testing';

let passed = 0;
let failed = 0;

async function it(desc: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${desc}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${desc}`);
    console.error(err);
  }
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

async function runTests() {
  // Mock session state for testing getAuthHeaders()
  let mockAccessToken: string | null = 'mock-supabase-jwt-token-xyz';

  // Dynamically import api module
  const { api, ApiError, getAuthHeaders } = await import('../apps/web/src/lib/api.js');
  const { supabase } = await import('../apps/web/src/lib/supabase.js');

  // Intercept supabase.auth.getSession
  supabase.auth.getSession = (async () => {
    if (!mockAccessToken) {
      return { data: { session: null }, error: null } as any;
    }
    return {
      data: {
        session: {
          access_token: mockAccessToken,
          user: { id: 'mock-user-id', email: 'tester@kinova.test' },
        },
      },
      error: null,
    } as any;
  }) as any;

  console.log('========================================================');
  console.log('Kinova: Frontend Typed API Client & Error Parsing Tests');
  console.log('========================================================\n');

  // -------------------------------------------------------------------------
  // 1. ApiError Class Tests
  // -------------------------------------------------------------------------
  console.log('--- 1. ApiError Class & Error Parsing ---');

  await it('ApiError instantiates with status, code, message, details, and retryAfter', () => {
    const err = new ApiError({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many attempts',
      details: { waitSeconds: 900 },
      retryAfter: 900,
    });

    assert(err instanceof Error, 'err is an instance of Error');
    assert(err instanceof ApiError, 'err is an instance of ApiError');
    assert.strictEqual(err.name, 'ApiError');
    assert.strictEqual(err.status, 429);
    assert.strictEqual(err.code, 'TOO_MANY_REQUESTS');
    assert.strictEqual(err.message, 'Too many attempts');
    assert.deepStrictEqual(err.details, { waitSeconds: 900 });
    assert.strictEqual(err.retryAfter, 900);
  });

  await it('ApiError supports optional details and retryAfter', () => {
    const err = new ApiError({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Access denied',
    });

    assert.strictEqual(err.status, 403);
    assert.strictEqual(err.code, 'FORBIDDEN');
    assert.strictEqual(err.details, undefined);
    assert.strictEqual(err.retryAfter, undefined);
  });

  // -------------------------------------------------------------------------
  // 2. Auth Headers & Token Extraction
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Auth Headers & Session Token Extraction ---');

  await it('getAuthHeaders() returns Authorization Bearer header when token present', async () => {
    mockAccessToken = 'test-token-12345';
    const headers = await getAuthHeaders();
    assert.strictEqual(headers.Authorization, 'Bearer test-token-12345');
  });

  await it('getAuthHeaders() returns empty object when session is null', async () => {
    mockAccessToken = null;
    const headers = await getAuthHeaders();
    assert.deepStrictEqual(headers, {});
  });

  // -------------------------------------------------------------------------
  // 3. HTTP Request Interception Server for Client Verification
  // -------------------------------------------------------------------------
  console.log('\n--- 3. API Request Construction, Headers & Endpoints ---');

  let lastCapturedRequest: CapturedRequest | null = null;
  let mockResponseStatusCode = 200;
  let mockResponseBody: any = { success: true, data: {} };
  let mockResponseHeaders: Record<string, string> = { 'Content-Type': 'application/json' };

  const testServer: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let parsedBody: any = null;
    if (rawBody && req.headers['content-type']?.includes('application/json')) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
    }

    lastCapturedRequest = {
      method: req.method || 'GET',
      url: req.url || '/',
      headers: req.headers,
      body: parsedBody,
    };

    res.writeHead(mockResponseStatusCode, mockResponseHeaders);
    res.end(JSON.stringify(mockResponseBody));
  });

  await new Promise<void>(resolve => testServer.listen(0, '127.0.0.1', () => resolve()));
  const serverPort = (testServer.address() as any).port;

  // Point VITE_API_URL to test server
  process.env.VITE_API_URL = `http://127.0.0.1:${serverPort}`;

  // Restore access token for authenticated tests
  mockAccessToken = 'mock-bearer-token-abc';

  await it('api.health() constructs GET /health without mandatory auth', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { status: 'ok', timestamp: '2026-01-01', version: '0.1.0', services: { database: 'connected', auth: 'configured' } };

    const res = await api.health();
    assert.strictEqual(res.status, 'ok');
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/health');
  });

  await it('api.me() constructs GET /api/me with Bearer authorization', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { id: 'u1', email: 'test@kinova.test', appUser: null } };

    const res = await api.me();
    assert.strictEqual(res.data.id, 'u1');
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/me');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], 'Bearer mock-bearer-token-abc');
  });

  // Circles
  await it('api.circles.list() calls GET /api/circles', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: [{ id: 'c1', name: 'Circle A', myRole: 'OWNER' }] };

    const res = await api.circles.list();
    assert.strictEqual(res.data.length, 1);
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], 'Bearer mock-bearer-token-abc');
  });

  await it('api.circles.create() calls POST /api/circles with payload', async () => {
    mockResponseStatusCode = 201;
    mockResponseBody = { success: true, data: { circle: { id: 'c1', name: 'New Circle' }, myRole: 'OWNER' } };

    const res = await api.circles.create({ name: 'New Circle', recipientName: 'Grandma' });
    assert.strictEqual(res.data.circle.name, 'New Circle');
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles');
    assert.deepStrictEqual(lastCapturedRequest?.body, { name: 'New Circle', recipientName: 'Grandma' });
  });

  await it('api.circles.getDetails() calls GET /api/circles/:id', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { circle: { id: 'circle-123' }, myRole: 'OWNER', capabilities: {} } };

    await api.circles.getDetails('circle-123');
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/circle-123');
  });

  await it('api.circles.update() calls PATCH /api/circles/:id with updates', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { id: 'circle-123', name: 'Updated Name' } };

    await api.circles.update('circle-123', { name: 'Updated Name' });
    assert.strictEqual(lastCapturedRequest?.method, 'PATCH');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/circle-123');
    assert.deepStrictEqual(lastCapturedRequest?.body, { name: 'Updated Name' });
  });

  // Members
  await it('api.members.list() calls GET /api/circles/:id/members', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: [] };

    await api.members.list('c-1');
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/members');
  });

  await it('api.members.updateRole() calls PATCH /api/circles/:id/members/:id/role', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { id: 'm-1', role: 'HELPER' } };

    await api.members.updateRole('c-1', 'm-1', { role: 'HELPER' });
    assert.strictEqual(lastCapturedRequest?.method, 'PATCH');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/members/m-1/role');
    assert.deepStrictEqual(lastCapturedRequest?.body, { role: 'HELPER' });
  });

  await it('api.members.remove() calls DELETE /api/circles/:id/members/:id', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { id: 'm-1', status: 'REMOVED' } };

    await api.members.remove('c-1', 'm-1');
    assert.strictEqual(lastCapturedRequest?.method, 'DELETE');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/members/m-1');
  });

  // Invitations
  await it('api.invitations.create() calls POST /api/circles/:id/invitations', async () => {
    mockResponseStatusCode = 201;
    mockResponseBody = { success: true, data: { invitation: { id: 'i-1' }, token: 'token-64-hex' } };

    await api.invitations.create('c-1', { email: 'invitee@kinova.test', role: 'HELPER' });
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/invitations');
    assert.deepStrictEqual(lastCapturedRequest?.body, { email: 'invitee@kinova.test', role: 'HELPER' });
  });

  await it('api.invitations.list() calls GET /api/circles/:id/invitations', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: [] };

    await api.invitations.list('c-1');
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/invitations');
  });

  await it('api.invitations.revoke() calls DELETE /api/circles/:id/invitations/:id', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { id: 'inv-1', status: 'REVOKED' } };

    await api.invitations.revoke('c-1', 'inv-1');
    assert.strictEqual(lastCapturedRequest?.method, 'DELETE');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/invitations/inv-1');
  });

  await it('api.invitations.preview() is PUBLIC: calls GET /api/invitations/:token with skipAuth', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { circleName: 'Preview Circle', role: 'HELPER', expiresAt: '2026-01-01' } };

    await api.invitations.preview('hex-token-123');
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/invitations/hex-token-123');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], undefined, 'Public preview attaches NO authorization header');
  });

  await it('api.invitations.accept() calls POST /api/invitations/accept with Bearer auth', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { circleId: 'c-1', role: 'HELPER' } };

    await api.invitations.accept({ token: 'hex-token-123' });
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/invitations/accept');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], 'Bearer mock-bearer-token-abc');
    assert.deepStrictEqual(lastCapturedRequest?.body, { token: 'hex-token-123' });
  });

  await it('api.invitations.reject() is PUBLIC: calls POST /api/invitations/reject with skipAuth', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { message: 'Invitation declined' } };

    await api.invitations.reject('hex-token-123');
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/invitations/reject');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], undefined, 'Public reject attaches NO authorization header');
    assert.deepStrictEqual(lastCapturedRequest?.body, { token: 'hex-token-123' });
  });

  // Transfers
  await it('api.transfers.listIncoming() calls GET /api/transfers/incoming', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: [] };

    await api.transfers.listIncoming();
    assert.strictEqual(lastCapturedRequest?.method, 'GET');
    assert.strictEqual(lastCapturedRequest?.url, '/api/transfers/incoming');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], 'Bearer mock-bearer-token-abc');
  });

  await it('api.transfers.initiate() calls POST /api/circles/:id/ownership-transfer', async () => {
    mockResponseStatusCode = 201;
    mockResponseBody = { success: true, data: { id: 'offer-1', status: 'PENDING' } };

    await api.transfers.initiate('c-1', { proposedOwnerId: '00000000-0000-0000-0000-000000000002' });
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/ownership-transfer');
    assert.deepStrictEqual(lastCapturedRequest?.body, { proposedOwnerId: '00000000-0000-0000-0000-000000000002' });
  });

  await it('api.transfers.accept() sends x-reauth-token header and transferId body', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { success: true, newRole: 'OWNER' } };

    await api.transfers.accept(
      'c-1',
      { transferId: '00000000-0000-0000-0000-000000000010' },
      'hmac.signed.reauth.proof'
    );

    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/ownership-transfer/accept');
    assert.strictEqual(lastCapturedRequest?.headers['x-reauth-token'], 'hmac.signed.reauth.proof');
    assert.strictEqual(lastCapturedRequest?.headers['authorization'], 'Bearer mock-bearer-token-abc');
    assert.deepStrictEqual(lastCapturedRequest?.body, { transferId: '00000000-0000-0000-0000-000000000010' });
  });

  await it('api.transfers.reject() calls POST /api/circles/:id/ownership-transfer/reject', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { success: true, status: 'REJECTED' } };

    await api.transfers.reject('c-1', { transferId: '00000000-0000-0000-0000-000000000010' });
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/ownership-transfer/reject');
    assert.deepStrictEqual(lastCapturedRequest?.body, { transferId: '00000000-0000-0000-0000-000000000010' });
  });

  await it('api.transfers.cancel() calls POST /api/circles/:id/ownership-transfer/cancel', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { success: true, status: 'CANCELLED' } };

    await api.transfers.cancel('c-1', { transferId: '00000000-0000-0000-0000-000000000010' });
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/circles/c-1/ownership-transfer/cancel');
    assert.deepStrictEqual(lastCapturedRequest?.body, { transferId: '00000000-0000-0000-0000-000000000010' });
  });

  // Re-authentication
  await it('api.auth.reauthenticate() calls POST /api/auth/reauthenticate with credentials', async () => {
    mockResponseStatusCode = 200;
    mockResponseBody = { success: true, data: { reauthToken: 'jwt.token.proof', expiresInSeconds: 300 } };

    const res = await api.auth.reauthenticate('my-password-123', 'ownership_transfer');
    assert.strictEqual(res.data.reauthToken, 'jwt.token.proof');
    assert.strictEqual(lastCapturedRequest?.method, 'POST');
    assert.strictEqual(lastCapturedRequest?.url, '/api/auth/reauthenticate');
    assert.deepStrictEqual(lastCapturedRequest?.body, { password: 'my-password-123', purpose: 'ownership_transfer' });
  });

  // -------------------------------------------------------------------------
  // 4. Server Error Parsing & Status Propagation
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Error Envelope, Status & Retry-After Header Propagation ---');

  await it('throws ApiError with server code, message and details on HTTP 400', async () => {
    mockResponseStatusCode = 400;
    mockResponseBody = {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid input payload',
        details: { email: ['Invalid email format'] },
      },
    };

    let caughtErr: any = null;
    try {
      await api.circles.create({ name: 'A', recipientName: '' });
    } catch (err) {
      caughtErr = err;
    }

    assert(caughtErr instanceof ApiError, 'Error is an instance of ApiError');
    assert.strictEqual(caughtErr.status, 400);
    assert.strictEqual(caughtErr.code, 'VALIDATION_ERROR');
    assert.strictEqual(caughtErr.message, 'Invalid input payload');
    assert.deepStrictEqual(caughtErr.details, { email: ['Invalid email format'] });
  });

  await it('parses Retry-After header and sets retryAfter on HTTP 429', async () => {
    mockResponseStatusCode = 429;
    mockResponseHeaders = { 'Content-Type': 'application/json', 'Retry-After': '900' };
    mockResponseBody = {
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Rate limit exceeded. Try again in 15 minutes.',
      },
    };

    let caughtErr: any = null;
    try {
      await api.auth.reauthenticate('wrong-pass');
    } catch (err) {
      caughtErr = err;
    }

    assert(caughtErr instanceof ApiError, 'Error is ApiError');
    assert.strictEqual(caughtErr.status, 429);
    assert.strictEqual(caughtErr.code, 'TOO_MANY_REQUESTS');
    assert.strictEqual(caughtErr.retryAfter, 900);
  });

  await it('falls back to HTTP status name when server returns non-JSON error', async () => {
    mockResponseStatusCode = 404;
    mockResponseHeaders = { 'Content-Type': 'text/plain' };
    mockResponseBody = 'Not Found';

    let caughtErr: any = null;
    try {
      await api.circles.getDetails('nonexistent');
    } catch (err) {
      caughtErr = err;
    }

    assert(caughtErr instanceof ApiError, 'Error is ApiError');
    assert.strictEqual(caughtErr.status, 404);
    assert.strictEqual(caughtErr.code, 'NOT_FOUND');
  });

  // Teardown test server
  testServer.close();

  console.log('\n========================================================');
  console.log(`Web API Client Test Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Unhandled error in test runner:', err);
  process.exit(1);
});
