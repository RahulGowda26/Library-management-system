const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { app, pool } = require('../server');

let server;
let port;
let adminCookie = '';

function request(method, path, body = null, cookie = adminCookie) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (cookie) headers['Cookie'] = cookie;
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, res => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        let parsed = raw;
        try { parsed = JSON.parse(raw); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('setup integration server and test admin auth', async () => {
  server = app.listen(0);
  port = server.address().port;

  const health = await request('GET', '/api/health', null, '');
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);

  const email = `itest_${Date.now()}@fieldnote.test`;
  const reg = await request('POST', '/api/auth/register', {
    full_name: 'Integration Tester',
    email,
    password: 'password123',
    role: 'Librarian'
  }, '');
  assert.equal(reg.status, 201);
  adminCookie = (reg.headers['set-cookie'] || [])[0]?.split(';')[0] || '';
  assert.ok(adminCookie.startsWith('fieldnote_session='));

  // Edge Case: Duplicate email registration -> 409
  const dup = await request('POST', '/api/auth/register', {
    full_name: 'Duplicate User',
    email,
    password: 'password123'
  }, '');
  assert.equal(dup.status, 409);

  // Edge Case: Wrong password -> 401
  const badLogin = await request('POST', '/api/auth/login', {
    email,
    password: 'wrongpassword'
  }, '');
  assert.equal(badLogin.status, 401);

  // Clean up test staff user after tests
  await pool.query('DELETE FROM staff_users WHERE email = $1', [email]);
  await pool.query('DELETE FROM activity_logs WHERE description LIKE $1', ['%Integration Tester%']);
});

test('GROUP BY HAVING reports endpoint returns aggregate analytics', async () => {
  const res = await request('GET', '/api/reports');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.categories));
  assert.ok(Array.isArray(res.body.top_borrowers));
  assert.ok(Array.isArray(res.body.fine_breakdown));
  assert.ok(Array.isArray(res.body.prolific_authors));
});

test('Edge cases: empty search, invalid data, missing NOT NULL, FK violation', async () => {
  // EC-01: Empty search result
  const emptySearch = await request('GET', '/api/search?q=ZZZZ_NONEXISTENT_9999');
  assert.equal(emptySearch.status, 200);
  assert.equal(emptySearch.body.books.length, 0);

  // EC-03: Invalid data (invalid year / non-numeric ID)
  const badBook = await request('POST', '/api/books', {
    isbn: '978-0000009991',
    title: 'Invalid Year Book',
    publisher: 'Test',
    publication_year: 999,
    category: 'Test',
    shelf_location: 'Z-99',
    total_copies: 1,
    authors: ['Test Author']
  });
  assert.equal(badBook.status, 400);

  // EC-04: Foreign-key violation (issue with non-existent member/book ID)
  const fkFail = await request('POST', '/api/issues', {
    member_id: 999999,
    book_id: 999999,
    issue_date: '2026-12-13',
    duration_days: 14
  });
  assert.equal(fkFail.status, 404);

  // EC-05: Missing mandatory (NOT NULL) field
  const nullFail = await request('POST', '/api/members', {
    full_name: '',
    email: 'missing@example.com'
  });
  assert.equal(nullFail.status, 400);
});

test('teardown integration server', async () => {
  if (server) server.close();
  if (pool) await pool.end();
});
