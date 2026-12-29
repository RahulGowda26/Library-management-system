require('dotenv').config();
const express = require('express');
const { Pool, types } = require('pg');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { HttpError, asInt, required, validDate, addDays, dayDiff, calculateFine, normalizeStatus, validateBook, validateMember, sqlValue } = require('./lib/logic');

// Keep DATE columns as YYYY-MM-DD strings and NUMERIC/BIGINT as JS numbers.
types.setTypeParser(1082, val => val);
types.setTypeParser(1700, val => (val === null ? null : Number(val)));
types.setTypeParser(20, val => (val === null ? null : Number(val)));

const app = express();
const PORT = Number(process.env.PORT || 3000);
const SESSION_COOKIE = 'fieldnote_session';
const SESSION_SECRET = (process.env.SESSION_SECRET || process.env.DATABASE_URL || 'fieldnote-dev-secret').trim();
const connectionString = (process.env.DATABASE_URL || '').trim();
const isLocalDb = !connectionString || /localhost|127\.0\.0\.1/.test(connectionString);

const pool = connectionString
  ? new Pool({
      connectionString,
      ssl: isLocalDb ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    })
  : null;

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: false, limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function requirePool() {
  if (!pool) {
    throw new HttpError(503, 'DATABASE_URL is not configured in .env. Paste your Supabase connection string and restart the server.');
  }
  return pool;
}

const q = async (sql, params = [], executor = null) => {
  const runner = executor || requirePool();
  return runner.query(sql, params);
};

async function logActivity(action, description, entityType = null, entityId = null, executor = null, userId = null) {
  await q(
    'INSERT INTO activity_logs (user_id, action_type, description, entity_type, entity_id) VALUES ($1,$2,$3,$4,$5)',
    [userId, action, description, entityType, entityId],
    executor
  );
}

async function withTransaction(work) {
  const client = await requirePool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function ensureAuthorIds(authorNames, client, userId) {
  const names = [...new Set((Array.isArray(authorNames) ? authorNames : []).map(x => String(x).trim()).filter(Boolean))];
  const ids = [];
  for (const name of names) {
    const clean = required(name, 'Author name', 180);
    const { rows } = await q(
      'INSERT INTO authors (user_id, author_name) VALUES ($1, $2) ON CONFLICT (user_id, author_name) DO UPDATE SET author_name = EXCLUDED.author_name RETURNING author_id',
      [userId, clean],
      client
    );
    ids.push(rows[0].author_id);
  }
  return ids;
}

function pgSqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return `'${value.toISOString()}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

// Authentication helpers (scrypt password hashing + HMAC-SHA256 signed HTTP-only cookies)
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, hash] = parts;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function signSession(user) {
  const payload = Buffer.from(JSON.stringify({
    uid: user.user_id,
    email: user.email,
    name: user.full_name,
    role: user.role || 'Librarian',
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.uid || !data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) cookies[k] = decodeURIComponent(v);
  }
  return cookies;
}

function setSessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${7 * 24 * 60 * 60}; SameSite=Lax`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
}

function requireAuth(req, res, next) {
  const session = verifySession(parseCookies(req)[SESSION_COOKIE]);
  if (!session) return res.status(401).json({ message: 'Please sign in to continue.' });
  req.user = session;
  return next();
}

const bookSelect = `SELECT b.book_id, b.user_id, b.isbn, b.title, b.publisher, b.publication_year, b.category,
  b.shelf_location, b.total_copies, b.created_at,
  COALESCE(STRING_AGG(DISTINCT a.author_name, ', ' ORDER BY a.author_name), '') AS authors,
  COUNT(DISTINCT CASE WHEN i.return_date IS NULL THEN i.issue_id END) AS active_loans,
  GREATEST(b.total_copies - COUNT(DISTINCT CASE WHEN i.return_date IS NULL THEN i.issue_id END), 0) AS available_copies
  FROM books b
  LEFT JOIN book_authors ba ON ba.book_id = b.book_id
  LEFT JOIN authors a ON a.author_id = ba.author_id
  LEFT JOIN issues i ON i.book_id = b.book_id
  GROUP BY b.book_id`;

const memberSelect = `SELECT m.member_id, m.user_id, m.full_name, m.email, m.phone_no, m.address, m.joined_on, m.status,
  COUNT(DISTINCT CASE WHEN i.return_date IS NULL THEN i.issue_id END) AS active_loans
  FROM members m
  LEFT JOIN issues i ON i.member_id = m.member_id
  GROUP BY m.member_id`;

const issueSelect = `SELECT i.issue_id, i.user_id, i.issue_date, i.due_date, i.return_date,
  b.book_id, b.title AS book_title, b.isbn, b.shelf_location,
  m.member_id, m.full_name AS member_name, m.email,
  f.fine_id, f.overdue_days, f.amount AS fine_amount, f.status AS fine_status, f.payment_date,
  CASE WHEN i.return_date IS NOT NULL THEN 'Returned'
       WHEN i.due_date < CURRENT_DATE THEN 'Overdue'
       ELSE 'Active' END AS loan_status
  FROM issues i
  JOIN books b ON b.book_id = i.book_id
  JOIN members m ON m.member_id = i.member_id
  LEFT JOIN fines f ON f.issue_id = i.issue_id`;

// Public health & authentication routes
app.get('/api/health', asyncRoute(async (req, res) => {
  await q('SELECT 1');
  res.json({ ok: true, database: 'connected', provider: 'supabase-postgres' });
}));

app.get('/api/auth/me', asyncRoute(async (req, res) => {
  const { rows: [cnt] } = await q('SELECT COUNT(*) AS count FROM staff_users');
  const needsSetup = Number(cnt?.count || 0) === 0;
  const session = verifySession(parseCookies(req)[SESSION_COOKIE]);
  if (!session) return res.json({ authenticated: false, needs_setup: needsSetup, user: null });
  const { rows: [user] } = await q('SELECT user_id, full_name, email, role FROM staff_users WHERE user_id = $1', [session.uid]);
  if (!user) {
    clearSessionCookie(res);
    return res.json({ authenticated: false, needs_setup: needsSetup, user: null });
  }
  return res.json({ authenticated: true, needs_setup: false, user });
}));

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const fullName = required(req.body.full_name, 'Full name', 150);
  const email = required(req.body.email, 'Email', 180).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  const password = String(req.body.password || '');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');

  const { rows: [existing] } = await q('SELECT user_id FROM staff_users WHERE email = $1', [email]);
  if (existing) throw new HttpError(409, 'An account with this email already exists.');

  const requestedRole = String(req.body.role || 'Librarian').trim();
  const role = ['Librarian', 'Member'].includes(requestedRole) ? requestedRole : 'Librarian';

  const passwordHash = hashPassword(password);
  const { rows: [created] } = await q(
    'INSERT INTO staff_users (full_name, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING user_id, full_name, email, role',
    [fullName, email, passwordHash, role]
  );
  await logActivity('Account registered', `Created ${role.toLowerCase()} account for ${fullName}.`, 'staff', created.user_id, null, created.user_id);
  setSessionCookie(res, signSession(created));
  res.status(201).json({ user: created, message: 'Account created.' });
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = required(req.body.email, 'Email', 180).toLowerCase();
  const password = String(req.body.password || '');
  if (!password) throw new HttpError(400, 'Password is required.');

  const { rows: [user] } = await q('SELECT user_id, full_name, email, password_hash, role FROM staff_users WHERE email = $1', [email]);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'Invalid email or password.');
  }
  const safeUser = { user_id: user.user_id, full_name: user.full_name, email: user.email, role: user.role };
  setSessionCookie(res, signSession(safeUser));
  res.json({ user: safeUser, message: 'Signed in.' });
}));

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ message: 'Signed out.' });
});

// Protect all remaining /api routes
app.use('/api', requireAuth);

function requireAdmin(req, res, next) {
  if (req.user?.role === 'Member') {
    return res.status(403).json({ message: 'Administrator (Librarian) access is required for this action.' });
  }
  return next();
}

// Member (User) self-service portal endpoints
app.get('/api/member/dashboard', asyncRoute(async (req, res) => {
  const email = String(req.user?.email || '').toLowerCase();
  const { rows: members } = await q(`SELECT * FROM (${memberSelect}) AS m WHERE LOWER(m.email) = $1 ORDER BY m.member_id ASC`, [email]);
  if (!members.length) {
    return res.json({ member: null, members: [], loans: [], reservations: [], fines: [], books: [] });
  }
  const memberIds = members.map(m => Number(m.member_id));
  const ownerIds = [...new Set(members.map(m => Number(m.user_id)).filter(Boolean))];
  const [
    { rows: books },
    { rows: loans },
    { rows: reservations },
    { rows: fines },
  ] = await Promise.all([
    ownerIds.length
      ? q(`SELECT * FROM (${bookSelect}) AS b WHERE b.user_id = ANY($1::int[]) ORDER BY b.title`, [ownerIds])
      : Promise.resolve({ rows: [] }),
    q(`${issueSelect} WHERE i.member_id = ANY($1::int[]) ORDER BY i.issue_date DESC`, [memberIds]),
    q(
      `SELECT r.*, b.title AS book_title, b.isbn FROM reservations r
       JOIN books b ON b.book_id = r.book_id
       WHERE r.member_id = ANY($1::int[]) ORDER BY r.reservation_date DESC`,
      [memberIds]
    ),
    q(
      `SELECT f.*, b.title AS book_title FROM fines f
       JOIN issues i ON i.issue_id = f.issue_id
       JOIN books b ON b.book_id = i.book_id
       WHERE i.member_id = ANY($1::int[]) ORDER BY f.assessed_on DESC`,
      [memberIds]
    ),
  ]);
  res.json({ member: members[0], members, loans, reservations, fines, books });
}));

app.post('/api/member/reservations', asyncRoute(async (req, res) => {
  const email = String(req.user?.email || '').toLowerCase();
  const bookId = asInt(req.body.book_id, 'Book', 1);
  const todayStr = new Date().toISOString().slice(0, 10);
  const pickupDeadline = addDays(todayStr, 2);
  const expiryDate = addDays(todayStr, 7);
  const id = await withTransaction(async client => {
    const { rows: [book] } = await q('SELECT book_id, user_id, title FROM books WHERE book_id = $1', [bookId], client);
    if (!book) throw new HttpError(404, 'Book not found.');
    const { rows: [member] } = await q(
      'SELECT member_id, user_id, full_name, status FROM members WHERE LOWER(email) = $1 AND user_id = $2 FOR UPDATE',
      [email, book.user_id],
      client
    );
    if (!member) throw new HttpError(404, 'No library member profile is linked to your email under this library admin.');
    if (member.status !== 'Active') throw new HttpError(409, 'Only active members can place reservations.');
    const { rows: [created] } = await q(
      'INSERT INTO reservations (user_id,member_id,book_id,reservation_date,pickup_deadline,expiry_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING reservation_id',
      [book.user_id, member.member_id, bookId, todayStr, pickupDeadline, expiryDate],
      client
    );
    await logActivity('Reservation created', `Member ${member.full_name} reserved “${book.title}”.`, 'reservation', created.reservation_id, client, book.user_id);
    return created.reservation_id;
  });
  res.status(201).json({ reservation_id: id, message: 'Book reserved successfully.' });
}));

// Aggregate & GROUP BY ... HAVING reports endpoint
app.get('/api/reports', requireAdmin, asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const [
    { rows: categories },
    { rows: topBorrowers },
    { rows: fineBreakdown },
    { rows: prolificAuthors },
  ] = await Promise.all([
    q(`
      SELECT b.category,
             COUNT(DISTINCT b.book_id) AS title_count,
             COALESCE(SUM(b.total_copies), 0) AS total_copies,
             COUNT(DISTINCT i.issue_id) AS total_issues
      FROM books b
      LEFT JOIN issues i ON i.book_id = b.book_id
      WHERE b.user_id = $1
      GROUP BY b.category
      HAVING COUNT(DISTINCT b.book_id) >= 1
      ORDER BY total_issues DESC, total_copies DESC
    `, [uid]),
    q(`
      SELECT m.member_id, m.full_name, m.status,
             COUNT(i.issue_id) AS total_loans,
             COUNT(CASE WHEN i.return_date IS NULL THEN 1 END) AS active_loans,
             COALESCE(SUM(f.amount), 0) AS total_fines
      FROM members m
      JOIN issues i ON i.member_id = m.member_id
      LEFT JOIN fines f ON f.issue_id = i.issue_id
      WHERE m.user_id = $1
      GROUP BY m.member_id, m.full_name, m.status
      HAVING COUNT(i.issue_id) >= 1
      ORDER BY total_loans DESC, total_fines DESC
    `, [uid]),
    q(`
      SELECT f.status,
             COUNT(f.fine_id) AS fine_count,
             COALESCE(SUM(f.amount), 0) AS total_amount,
             ROUND(AVG(f.overdue_days), 1) AS avg_overdue_days
      FROM fines f
      WHERE f.user_id = $1
      GROUP BY f.status
      HAVING SUM(f.amount) > 0
      ORDER BY total_amount DESC
    `, [uid]),
    q(`
      SELECT a.author_id, a.author_name,
             COUNT(ba.book_id) AS titles_authored
      FROM authors a
      JOIN book_authors ba ON ba.author_id = a.author_id
      WHERE a.user_id = $1
      GROUP BY a.author_id, a.author_name
      HAVING COUNT(ba.book_id) >= 1
      ORDER BY titles_authored DESC, a.author_name ASC
    `, [uid]),
  ]);
  res.json({ categories, top_borrowers: topBorrowers, fine_breakdown: fineBreakdown, prolific_authors: prolificAuthors });
}));

// Dashboard and search
app.get('/api/dashboard', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const [
    { rows: [books] },
    { rows: [loans] },
    { rows: [fines] },
    { rows: [members] },
    { rows: recent },
  ] = await Promise.all([
    q('SELECT COUNT(*) AS total_titles, COALESCE(SUM(total_copies), 0) AS total_copies FROM books WHERE user_id = $1', [uid]),
    q(`SELECT COUNT(*) AS active_loans,
      COALESCE(SUM(CASE WHEN due_date < CURRENT_DATE THEN 1 ELSE 0 END), 0) AS overdue_returns
      FROM issues WHERE user_id = $1 AND return_date IS NULL`, [uid]),
    q(`SELECT COALESCE(SUM(CASE WHEN status = 'Unpaid' THEN amount ELSE 0 END), 0) AS unpaid_fines FROM fines WHERE user_id = $1`, [uid]),
    q('SELECT COUNT(*) AS total_members FROM members WHERE user_id = $1', [uid]),
    q('SELECT * FROM activity_logs WHERE user_id = $1 ORDER BY created_at DESC, activity_id DESC LIMIT 10', [uid]),
  ]);
  res.json({ ...books, ...loans, ...fines, ...members, recent_activity: recent });
}));

app.get('/api/search', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const raw = String(req.query.q || '').trim();
  if (!raw) return res.json({ books: [], authors: [], members: [] });
  const term = `%${raw}%`;
  const [{ rows: books }, { rows: authors }, { rows: members }] = await Promise.all([
    q(
      `SELECT * FROM (${bookSelect}) AS b WHERE b.user_id = $1 AND (b.title ILIKE $2 OR b.isbn ILIKE $2 OR b.authors ILIKE $2) ORDER BY b.title LIMIT 8`,
      [uid, term]
    ),
    q(
      `SELECT a.author_id, a.author_name, COUNT(ba.book_id) AS books_count
       FROM authors a LEFT JOIN book_authors ba ON ba.author_id = a.author_id
       WHERE a.user_id = $1 AND (a.author_name ILIKE $2 OR CAST(a.author_id AS TEXT) ILIKE $2)
       GROUP BY a.author_id ORDER BY a.author_name LIMIT 6`,
      [uid, term]
    ),
    q(
      `SELECT m.member_id, m.full_name, m.email, m.status FROM members m
       WHERE m.user_id = $1 AND (m.full_name ILIKE $2 OR m.email ILIKE $2 OR CAST(m.member_id AS TEXT) ILIKE $2)
       ORDER BY m.full_name LIMIT 6`,
      [uid, term]
    ),
  ]);
  res.json({ books, authors, members });
}));

// Books catalog
app.get('/api/books', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const raw = String(req.query.q || '').trim();
  if (!raw) {
    const { rows } = await q(`SELECT * FROM (${bookSelect}) AS b WHERE b.user_id = $1 ORDER BY b.title`, [uid]);
    return res.json(rows);
  }
  const term = `%${raw}%`;
  const { rows } = await q(
    `SELECT * FROM (${bookSelect}) AS b
     WHERE b.user_id = $1 AND (b.title ILIKE $2 OR b.isbn ILIKE $2 OR b.category ILIKE $2 OR b.shelf_location ILIKE $2 OR b.authors ILIKE $2)
     ORDER BY b.title`,
    [uid, term]
  );
  res.json(rows);
}));

app.get('/api/books/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Book ID', 1);
  const { rows: [book] } = await q(`SELECT * FROM (${bookSelect}) AS b WHERE b.book_id = $1 AND b.user_id = $2`, [id, uid]);
  if (!book) throw new HttpError(404, 'Book not found.');
  const { rows: authors } = await q(
    'SELECT a.author_id, a.author_name FROM authors a JOIN book_authors ba ON ba.author_id = a.author_id WHERE ba.book_id = $1 ORDER BY a.author_name',
    [book.book_id]
  );
  const { rows: history } = await q(`${issueSelect} WHERE i.book_id = $1 AND i.user_id = $2 ORDER BY i.issue_date DESC LIMIT 30`, [book.book_id, uid]);
  res.json({ ...book, author_list: authors, history });
}));

app.post('/api/books', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const data = validateBook(req.body);
  const id = await withTransaction(async client => {
    const { rows: [created] } = await q(
      'INSERT INTO books (user_id,isbn,title,publisher,publication_year,category,shelf_location,total_copies) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING book_id',
      [uid, data.isbn, data.title, data.publisher, data.publication_year, data.category, data.shelf_location, data.total_copies],
      client
    );
    const authorIds = await ensureAuthorIds(data.authors, client, uid);
    for (const authorId of authorIds) {
      await q('INSERT INTO book_authors (book_id,author_id) VALUES ($1,$2)', [created.book_id, authorId], client);
    }
    await logActivity('Book added', `Added “${data.title}” to the catalog.`, 'book', created.book_id, client, uid);
    return created.book_id;
  });
  res.status(201).json({ book_id: id, message: 'Book added.' });
}));

app.put('/api/books/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Book ID', 1);
  const data = validateBook(req.body);
  await withTransaction(async client => {
    const { rows: [existing] } = await q('SELECT book_id FROM books WHERE book_id = $1 AND user_id = $2 FOR UPDATE', [id, uid], client);
    if (!existing) throw new HttpError(404, 'Book not found.');
    const { rows: [active] } = await q('SELECT COUNT(*) AS count FROM issues WHERE book_id = $1 AND return_date IS NULL', [id], client);
    if (data.total_copies < Number(active.count)) {
      throw new HttpError(409, `Total copies cannot be lower than the ${active.count} copies currently on loan.`);
    }
    await q(
      'UPDATE books SET isbn=$1,title=$2,publisher=$3,publication_year=$4,category=$5,shelf_location=$6,total_copies=$7,updated_at=NOW() WHERE book_id=$8 AND user_id=$9',
      [data.isbn, data.title, data.publisher, data.publication_year, data.category, data.shelf_location, data.total_copies, id, uid],
      client
    );
    const authorIds = await ensureAuthorIds(data.authors, client, uid);
    await q('DELETE FROM book_authors WHERE book_id = $1', [id], client);
    for (const authorId of authorIds) {
      await q('INSERT INTO book_authors (book_id,author_id) VALUES ($1,$2)', [id, authorId], client);
    }
    await logActivity('Book updated', `Updated “${data.title}”.`, 'book', id, client, uid);
  });
  res.json({ message: 'Book updated.' });
}));

app.delete('/api/books/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Book ID', 1);
  await withTransaction(async client => {
    const { rows: [book] } = await q('SELECT title FROM books WHERE book_id = $1 AND user_id = $2 FOR UPDATE', [id, uid], client);
    if (!book) throw new HttpError(404, 'Book not found.');
    const { rows: [history] } = await q('SELECT COUNT(*) AS count FROM issues WHERE book_id = $1', [id], client);
    if (Number(history.count)) {
      throw new HttpError(409, 'This book has circulation history and cannot be deleted. You can set its total copies to zero instead.');
    }
    const { rows: [holds] } = await q('SELECT COUNT(*) AS count FROM reservations WHERE book_id = $1', [id], client);
    if (Number(holds.count)) throw new HttpError(409, 'This book has reservation history and cannot be deleted.');
    await q('DELETE FROM books WHERE book_id = $1 AND user_id = $2', [id, uid], client);
    await logActivity('Book removed', `Removed “${book.title}” from the catalog.`, 'book', id, client, uid);
  });
  res.json({ message: 'Book deleted.' });
}));

// Authors directory
app.get('/api/authors', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const raw = String(req.query.q || '').trim();
  const term = `%${raw}%`;
  const { rows } = await q(
    `SELECT a.author_id, a.author_name, COUNT(DISTINCT ba.book_id) AS books_count
     FROM authors a LEFT JOIN book_authors ba ON ba.author_id = a.author_id
     WHERE a.user_id = $1 AND ($2 = '%%' OR a.author_name ILIKE $2 OR CAST(a.author_id AS TEXT) ILIKE $2)
     GROUP BY a.author_id ORDER BY a.author_name`,
    [uid, term]
  );
  res.json(rows);
}));

app.get('/api/authors/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Author ID', 1);
  const { rows: [author] } = await q('SELECT author_id, author_name, created_at FROM authors WHERE author_id = $1 AND user_id = $2', [id, uid]);
  if (!author) throw new HttpError(404, 'Author not found.');
  const { rows: books } = await q(
    `SELECT b.book_id, b.isbn, b.title, b.publisher, b.publication_year, b.category, b.shelf_location, b.total_copies,
      GREATEST(b.total_copies - (SELECT COUNT(*) FROM issues i WHERE i.book_id = b.book_id AND i.return_date IS NULL), 0) AS available_copies
     FROM books b JOIN book_authors ba ON ba.book_id = b.book_id
     WHERE ba.author_id = $1 AND b.user_id = $2 ORDER BY b.title`,
    [id, uid]
  );
  res.json({ ...author, books });
}));

app.post('/api/authors', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const name = required(req.body.author_name, 'Author name', 180);
  const { rows: [created] } = await q('INSERT INTO authors (user_id, author_name) VALUES ($1, $2) RETURNING author_id', [uid, name]);
  await logActivity('Author added', `Added author ${name}.`, 'author', created.author_id, null, uid);
  res.status(201).json({ author_id: created.author_id, message: 'Author added.' });
}));

app.post('/api/authors/:id/books', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const authorId = asInt(req.params.id, 'Author ID', 1);
  const bookId = asInt(req.body.book_id, 'Book', 1);
  await withTransaction(async client => {
    const { rows: [author] } = await q('SELECT author_name FROM authors WHERE author_id = $1 AND user_id = $2 FOR UPDATE', [authorId, uid], client);
    if (!author) throw new HttpError(404, 'Author not found.');
    const { rows: [book] } = await q('SELECT title FROM books WHERE book_id = $1 AND user_id = $2 FOR UPDATE', [bookId, uid], client);
    if (!book) throw new HttpError(404, 'Book not found.');
    const { rows: [linked] } = await q('SELECT 1 AS found FROM book_authors WHERE book_id = $1 AND author_id = $2', [bookId, authorId], client);
    if (linked) throw new HttpError(409, 'This book is already linked to the author.');
    await q('INSERT INTO book_authors (book_id,author_id) VALUES ($1,$2)', [bookId, authorId], client);
    await logActivity('Author linked', `Linked “${book.title}” to ${author.author_name}.`, 'author', authorId, client, uid);
  });
  res.status(201).json({ message: 'Book linked to author.' });
}));

app.put('/api/authors/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Author ID', 1);
  const name = required(req.body.author_name, 'Author name', 180);
  const { rows: [existing] } = await q('SELECT author_id FROM authors WHERE author_id = $1 AND user_id = $2', [id, uid]);
  if (!existing) throw new HttpError(404, 'Author not found.');
  await q('UPDATE authors SET author_name = $1 WHERE author_id = $2 AND user_id = $3', [name, id, uid]);
  await logActivity('Author updated', `Updated author name to ${name}.`, 'author', id, null, uid);
  res.json({ message: 'Author updated.' });
}));

app.delete('/api/authors/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Author ID', 1);
  const { rows: [author] } = await q('SELECT author_name FROM authors WHERE author_id = $1 AND user_id = $2', [id, uid]);
  if (!author) throw new HttpError(404, 'Author not found.');
  const { rows: [linked] } = await q('SELECT COUNT(*) AS count FROM book_authors WHERE author_id = $1', [id]);
  if (Number(linked.count)) throw new HttpError(409, 'This author is linked to catalog books. Remove the book links before deleting the author.');
  await q('DELETE FROM authors WHERE author_id = $1 AND user_id = $2', [id, uid]);
  await logActivity('Author removed', `Removed author ${author.author_name}.`, 'author', id, null, uid);
  res.json({ message: 'Author deleted.' });
}));

// Members registry
app.get('/api/members', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const raw = String(req.query.q || '').trim();
  if (!raw) {
    const { rows } = await q(`SELECT * FROM (${memberSelect}) AS m WHERE m.user_id = $1 ORDER BY m.full_name`, [uid]);
    return res.json(rows);
  }
  const term = `%${raw}%`;
  const { rows } = await q(
    `SELECT * FROM (${memberSelect}) AS m
     WHERE m.user_id = $1 AND (m.full_name ILIKE $2 OR m.email ILIKE $2 OR m.phone_no ILIKE $2 OR CAST(m.member_id AS TEXT) ILIKE $2)
     ORDER BY m.full_name`,
    [uid, term]
  );
  res.json(rows);
}));

app.get('/api/members/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Member ID', 1);
  const { rows: [member] } = await q(`SELECT * FROM (${memberSelect}) AS m WHERE m.member_id = $1 AND m.user_id = $2`, [id, uid]);
  if (!member) throw new HttpError(404, 'Member not found.');
  const { rows: history } = await q(`${issueSelect} WHERE i.member_id = $1 AND i.user_id = $2 ORDER BY i.issue_date DESC LIMIT 100`, [id, uid]);
  const { rows: reservations } = await q(
    'SELECT r.*, b.title AS book_title FROM reservations r JOIN books b ON b.book_id = r.book_id WHERE r.member_id = $1 AND r.user_id = $2 ORDER BY r.reservation_date DESC LIMIT 30',
    [id, uid]
  );
  res.json({ ...member, history, reservations });
}));

app.post('/api/members', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const data = validateMember(req.body);
  const { rows: [created] } = await q(
    'INSERT INTO members (user_id,full_name,email,phone_no,address,joined_on,status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING member_id',
    [uid, data.full_name, data.email, data.phone_no, data.address, data.joined_on, data.status]
  );
  await logActivity('Member added', `Registered ${data.full_name}.`, 'member', created.member_id, null, uid);
  res.status(201).json({ member_id: created.member_id, message: 'Member added.' });
}));

app.put('/api/members/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Member ID', 1);
  const data = validateMember(req.body);
  const { rows: [existing] } = await q('SELECT member_id FROM members WHERE member_id = $1 AND user_id = $2', [id, uid]);
  if (!existing) throw new HttpError(404, 'Member not found.');
  await q(
    'UPDATE members SET full_name=$1,email=$2,phone_no=$3,address=$4,joined_on=$5,status=$6,updated_at=NOW() WHERE member_id=$7 AND user_id=$8',
    [data.full_name, data.email, data.phone_no, data.address, data.joined_on, data.status, id, uid]
  );
  await logActivity('Member updated', `Updated member record for ${data.full_name}.`, 'member', id, null, uid);
  res.json({ message: 'Member updated.' });
}));

app.delete('/api/members/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Member ID', 1);
  const { rows: [member] } = await q('SELECT full_name FROM members WHERE member_id = $1 AND user_id = $2', [id, uid]);
  if (!member) throw new HttpError(404, 'Member not found.');
  const { rows: [loans] } = await q('SELECT COUNT(*) AS count FROM issues WHERE member_id = $1', [id]);
  if (Number(loans.count)) throw new HttpError(409, 'This member has loan history and cannot be deleted. Change the account status instead.');
  const { rows: [holds] } = await q('SELECT COUNT(*) AS count FROM reservations WHERE member_id = $1', [id]);
  if (Number(holds.count)) throw new HttpError(409, 'This member has reservation records and cannot be deleted.');
  await q('DELETE FROM members WHERE member_id = $1 AND user_id = $2', [id, uid]);
  await logActivity('Member removed', `Removed member ${member.full_name}.`, 'member', id, null, uid);
  res.json({ message: 'Member deleted.' });
}));

// Circulation ledger and issue/return/renew operations
app.get('/api/issues', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const filter = String(req.query.status || 'All');
  if (!['All', 'Active', 'Overdue', 'Returned'].includes(filter)) throw new HttpError(400, 'Invalid circulation filter.');
  const where = filter === 'All' ? ' WHERE i.user_id = $1'
    : filter === 'Returned' ? ' WHERE i.user_id = $1 AND i.return_date IS NOT NULL'
    : filter === 'Overdue' ? ' WHERE i.user_id = $1 AND i.return_date IS NULL AND i.due_date < CURRENT_DATE'
    : ' WHERE i.user_id = $1 AND i.return_date IS NULL AND i.due_date >= CURRENT_DATE';
  const { rows } = await q(`${issueSelect}${where} ORDER BY CASE WHEN i.return_date IS NULL THEN 0 ELSE 1 END, i.due_date ASC, i.issue_id DESC`, [uid]);
  res.json(rows);
}));

app.get('/api/issues/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Issue ID', 1);
  const { rows: [issue] } = await q(`${issueSelect} WHERE i.issue_id = $1 AND i.user_id = $2`, [id, uid]);
  if (!issue) throw new HttpError(404, 'Circulation record not found.');
  res.json(issue);
}));

app.post('/api/issues', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const memberId = asInt(req.body.member_id, 'Member', 1);
  const bookId = asInt(req.body.book_id, 'Book', 1);
  const issueDate = validDate(req.body.issue_date, 'Issue date');
  const duration = asInt(req.body.duration_days, 'Loan duration', 1, 21);
  if (![7, 14, 21].includes(duration)) throw new HttpError(400, 'Loan duration must be 7, 14, or 21 days.');
  const dueDate = addDays(issueDate, duration);
  const issueId = await withTransaction(async client => {
    const { rows: [member] } = await q('SELECT member_id, full_name, status FROM members WHERE member_id = $1 AND user_id = $2 FOR UPDATE', [memberId, uid], client);
    if (!member) throw new HttpError(404, 'Member not found.');
    if (member.status !== 'Active') throw new HttpError(409, `Cannot issue to a ${member.status.toLowerCase()} member.`);
    const { rows: [book] } = await q('SELECT book_id, title, total_copies FROM books WHERE book_id = $1 AND user_id = $2 FOR UPDATE', [bookId, uid], client);
    if (!book) throw new HttpError(404, 'Book not found.');
    const { rows: [count] } = await q('SELECT COUNT(*) AS active FROM issues WHERE book_id = $1 AND user_id = $2 AND return_date IS NULL', [bookId, uid], client);
    if (Number(count.active) >= Number(book.total_copies)) throw new HttpError(409, 'No copies are currently available.');
    const { rows: [created] } = await q(
      'INSERT INTO issues (user_id,member_id,book_id,issue_date,due_date) VALUES ($1,$2,$3,$4,$5) RETURNING issue_id',
      [uid, memberId, bookId, issueDate, dueDate],
      client
    );
    await logActivity('Book issued', `Issued “${book.title}” to ${member.full_name}; due ${dueDate}.`, 'issue', created.issue_id, client, uid);
    return created.issue_id;
  });
  res.status(201).json({ issue_id: issueId, due_date: dueDate, message: 'Book issued.' });
}));

app.post('/api/issues/:id/return', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Issue ID', 1);
  const returnDate = validDate(req.body.return_date, 'Return date');
  const result = await withTransaction(async client => {
    const { rows: [issue] } = await q(
      `SELECT i.issue_id, i.issue_date, i.return_date, i.due_date, b.title, m.full_name
       FROM issues i JOIN books b ON b.book_id = i.book_id JOIN members m ON m.member_id = i.member_id
       WHERE i.issue_id = $1 AND i.user_id = $2 FOR UPDATE OF i`,
      [id, uid],
      client
    );
    if (!issue) throw new HttpError(404, 'Circulation record not found.');
    if (issue.return_date) throw new HttpError(409, 'This book has already been returned.');
    if (returnDate < String(issue.issue_date).slice(0, 10)) throw new HttpError(400, 'Return date cannot be earlier than the issue date.');
    const { overdueDays, amount } = calculateFine(issue.due_date, returnDate);
    await q('UPDATE issues SET return_date = $1 WHERE issue_id = $2 AND user_id = $3', [returnDate, id, uid], client);
    let fine = null;
    if (amount > 0) {
      const status = req.body.pay_fine_now ? 'Paid' : 'Unpaid';
      const paymentDate = status === 'Paid' ? returnDate : null;
      const { rows: [createdFine] } = await q(
        `INSERT INTO fines (user_id,issue_id,overdue_days,amount,status,assessed_on,payment_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (issue_id) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           overdue_days = EXCLUDED.overdue_days,
           amount = EXCLUDED.amount,
           status = EXCLUDED.status,
           assessed_on = EXCLUDED.assessed_on,
           payment_date = EXCLUDED.payment_date
         RETURNING fine_id`,
        [uid, id, overdueDays, amount, status, returnDate, paymentDate],
        client
      );
      fine = { fine_id: createdFine.fine_id, overdue_days: overdueDays, amount, status, payment_date: paymentDate };
    }
    await logActivity('Book returned', `Returned “${issue.title}” from ${issue.full_name}${amount ? `; fine ₹${amount.toFixed(2)} ${req.body.pay_fine_now ? 'paid' : 'unpaid'}` : ''}.`, 'issue', id, client, uid);
    if (amount && req.body.pay_fine_now) await logActivity('Fine paid', `Received ₹${amount.toFixed(2)} for “${issue.title}”.`, 'issue', id, client, uid);
    return { overdue_days: overdueDays, fine };
  });
  res.json({ ...result, message: 'Return recorded.' });
}));

app.post('/api/issues/:id/renew', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Issue ID', 1);
  const due = await withTransaction(async client => {
    const { rows: [issue] } = await q('SELECT issue_id, due_date, return_date FROM issues WHERE issue_id = $1 AND user_id = $2 FOR UPDATE', [id, uid], client);
    if (!issue) throw new HttpError(404, 'Circulation record not found.');
    if (issue.return_date) throw new HttpError(409, 'Returned books cannot be renewed.');
    const nextDue = addDays(issue.due_date, 7);
    await q('UPDATE issues SET due_date = $1 WHERE issue_id = $2 AND user_id = $3', [nextDue, id, uid], client);
    await logActivity('Loan renewed', `Extended loan #${id} by 7 days; new due date ${nextDue}.`, 'issue', id, client, uid);
    return nextDue;
  });
  res.json({ due_date: due, message: 'Loan renewed by 7 days.' });
}));

// Fines ledger
app.get('/api/fines', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const status = String(req.query.status || 'All');
  if (!['All', 'Unpaid', 'Paid', 'Waived'].includes(status)) throw new HttpError(400, 'Invalid fine status.');
  const where = status === 'All' ? 'WHERE f.user_id = $1' : 'WHERE f.user_id = $1 AND f.status = $2';
  const [{ rows }, { rows: [summary] }] = await Promise.all([
    q(
      `SELECT f.fine_id, f.issue_id, f.overdue_days, f.amount, f.status, f.assessed_on, f.payment_date,
        m.member_id, m.full_name AS member_name, b.title AS book_title, b.isbn
       FROM fines f JOIN issues i ON i.issue_id = f.issue_id JOIN members m ON m.member_id = i.member_id JOIN books b ON b.book_id = i.book_id ${where}
       ORDER BY CASE f.status WHEN 'Unpaid' THEN 0 ELSE 1 END, f.assessed_on DESC`,
      status === 'All' ? [uid] : [uid, status]
    ),
    q(`SELECT
      COALESCE(SUM(CASE WHEN status = 'Unpaid' THEN amount ELSE 0 END), 0) AS unpaid,
      COALESCE(SUM(CASE WHEN status = 'Paid' THEN amount ELSE 0 END), 0) AS paid,
      COALESCE(SUM(CASE WHEN status = 'Waived' THEN amount ELSE 0 END), 0) AS waived
      FROM fines WHERE user_id = $1`, [uid]),
  ]);
  res.json({ rows, summary });
}));

app.patch('/api/fines/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Fine ID', 1);
  const status = normalizeStatus(req.body.status, ['Paid', 'Waived'], 'Fine status');
  const paymentDate = status === 'Paid' ? validDate(req.body.payment_date || new Date().toISOString().slice(0, 10), 'Payment date') : null;
  const result = await q("UPDATE fines SET status = $1, payment_date = $2 WHERE fine_id = $3 AND user_id = $4 AND status = 'Unpaid'", [status, paymentDate, id, uid]);
  if (!result.rowCount) throw new HttpError(404, 'Unpaid fine not found.');
  await logActivity(status === 'Paid' ? 'Fine paid' : 'Fine waived', `${status === 'Paid' ? 'Received payment for' : 'Waived'} fine #${id}.`, 'fine', id, null, uid);
  res.json({ message: status === 'Paid' ? 'Fine marked as paid.' : 'Fine waived.' });
}));

// Reservations
app.get('/api/reservations', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  await q("UPDATE reservations SET status = 'Expired' WHERE user_id = $1 AND status = 'Pending' AND expiry_date < CURRENT_DATE", [uid]);
  const status = String(req.query.status || 'All');
  if (!['All', 'Pending', 'Fulfilled', 'Cancelled', 'Expired'].includes(status)) throw new HttpError(400, 'Invalid reservation filter.');
  const where = status === 'All' ? 'WHERE r.user_id = $1' : 'WHERE r.user_id = $1 AND r.status = $2';
  const { rows } = await q(
    `SELECT r.*, m.full_name AS member_name, m.status AS member_status, b.title AS book_title, b.isbn,
      GREATEST(b.total_copies - (SELECT COUNT(*) FROM issues i WHERE i.book_id = b.book_id AND i.return_date IS NULL), 0) AS available_copies
     FROM reservations r JOIN members m ON m.member_id = r.member_id JOIN books b ON b.book_id = r.book_id ${where}
     ORDER BY CASE r.status WHEN 'Pending' THEN 0 ELSE 1 END, r.reservation_date DESC`,
    status === 'All' ? [uid] : [uid, status]
  );
  res.json(rows);
}));

app.post('/api/reservations', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const memberId = asInt(req.body.member_id, 'Member', 1);
  const bookId = asInt(req.body.book_id, 'Book', 1);
  const reservationDate = validDate(req.body.reservation_date, 'Reservation date');
  const pickupDeadline = validDate(req.body.pickup_deadline, 'Pickup deadline');
  const expiryDate = validDate(req.body.expiry_date, 'Expiry date');
  if (pickupDeadline < reservationDate || expiryDate < pickupDeadline) {
    throw new HttpError(400, 'Dates must follow Reservation date → Pickup deadline → Expiry date.');
  }
  const id = await withTransaction(async client => {
    const { rows: [member] } = await q('SELECT member_id, status FROM members WHERE member_id = $1 AND user_id = $2 FOR UPDATE', [memberId, uid], client);
    if (!member) throw new HttpError(404, 'Member not found.');
    if (member.status !== 'Active') throw new HttpError(409, 'Only active members can place reservations.');
    const { rows: [book] } = await q('SELECT book_id, title FROM books WHERE book_id = $1 AND user_id = $2', [bookId, uid], client);
    if (!book) throw new HttpError(404, 'Book not found.');
    const { rows: [created] } = await q(
      'INSERT INTO reservations (user_id,member_id,book_id,reservation_date,pickup_deadline,expiry_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING reservation_id',
      [uid, memberId, bookId, reservationDate, pickupDeadline, expiryDate],
      client
    );
    await logActivity('Reservation created', `Reserved “${book.title}” for member #${memberId}.`, 'reservation', created.reservation_id, client, uid);
    return created.reservation_id;
  });
  res.status(201).json({ reservation_id: id, message: 'Reservation created.' });
}));

app.post('/api/reservations/:id/fulfil', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Reservation ID', 1);
  const issueDate = validDate(req.body.issue_date || new Date().toISOString().slice(0, 10), 'Issue date');
  const duration = asInt(req.body.duration_days || 14, 'Loan duration', 1, 21);
  if (![7, 14, 21].includes(duration)) throw new HttpError(400, 'Loan duration must be 7, 14, or 21 days.');
  const output = await withTransaction(async client => {
    const { rows: [r] } = await q('SELECT * FROM reservations WHERE reservation_id = $1 AND user_id = $2 FOR UPDATE', [id, uid], client);
    if (!r) throw new HttpError(404, 'Reservation not found.');
    if (r.status !== 'Pending') throw new HttpError(409, 'Only pending reservations can be fulfilled.');
    if (r.expiry_date < issueDate) throw new HttpError(409, 'This reservation has expired.');
    const { rows: [member] } = await q('SELECT full_name, status FROM members WHERE member_id = $1 AND user_id = $2 FOR UPDATE', [r.member_id, uid], client);
    if (!member || member.status !== 'Active') throw new HttpError(409, 'The member account is not active.');
    const { rows: [book] } = await q('SELECT title, total_copies FROM books WHERE book_id = $1 AND user_id = $2 FOR UPDATE', [r.book_id, uid], client);
    if (!book) throw new HttpError(404, 'Book not found.');
    const { rows: [count] } = await q('SELECT COUNT(*) AS active FROM issues WHERE book_id = $1 AND user_id = $2 AND return_date IS NULL', [r.book_id, uid], client);
    if (Number(count.active) >= Number(book.total_copies)) throw new HttpError(409, 'No copies are available to fulfil this reservation.');
    const due = addDays(issueDate, duration);
    const { rows: [issue] } = await q(
      'INSERT INTO issues (user_id,member_id,book_id,issue_date,due_date) VALUES ($1,$2,$3,$4,$5) RETURNING issue_id',
      [uid, r.member_id, r.book_id, issueDate, due],
      client
    );
    await q("UPDATE reservations SET status = 'Fulfilled', fulfilled_issue_id = $1 WHERE reservation_id = $2 AND user_id = $3", [issue.issue_id, id, uid], client);
    await logActivity('Reservation fulfilled', `Reservation #${id} fulfilled; “${book.title}” issued to ${member.full_name}.`, 'reservation', id, client, uid);
    return { issue_id: issue.issue_id, due_date: due };
  });
  res.json({ ...output, message: 'Reservation fulfilled and book issued.' });
}));

app.patch('/api/reservations/:id', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const id = asInt(req.params.id, 'Reservation ID', 1);
  const status = normalizeStatus(req.body.status, ['Cancelled', 'Expired'], 'Reservation status');
  const result = await q("UPDATE reservations SET status = $1 WHERE reservation_id = $2 AND user_id = $3 AND status = 'Pending'", [status, id, uid]);
  if (!result.rowCount) throw new HttpError(404, 'Pending reservation not found.');
  await logActivity(`Reservation ${status.toLowerCase()}`, `Reservation #${id} marked ${status.toLowerCase()}.`, 'reservation', id, null, uid);
  res.json({ message: `Reservation ${status.toLowerCase()}.` });
}));

// Activity feed
app.get('/api/activity', asyncRoute(async (req, res) => {
  const { rows } = await q('SELECT * FROM activity_logs WHERE user_id = $1 ORDER BY created_at DESC, activity_id DESC LIMIT 150', [req.user.uid]);
  res.json(rows);
}));

// Strict, all-or-nothing imports
app.post('/api/import/:type', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const type = String(req.params.type);
  if (!['books', 'members'].includes(type)) throw new HttpError(404, 'Unsupported import type.');
  if (!Array.isArray(req.body.records) || !req.body.records.length) throw new HttpError(400, 'The import file contains no data rows.');
  if (req.body.records.length > 1000) throw new HttpError(400, 'Import is limited to 1,000 rows per file.');
  const errors = []; const normalized = []; const seen = new Set();
  req.body.records.forEach((row, index) => {
    try {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new HttpError(400, 'Row must be an object.');
      if (type === 'books') {
        const data = validateBook(row);
        const key = data.isbn.toLowerCase();
        if (seen.has(key)) throw new HttpError(400, 'Duplicate ISBN within this file.');
        seen.add(key); normalized.push(data);
      } else {
        const data = validateMember(row);
        const key = data.email.toLowerCase();
        if (seen.has(key)) throw new HttpError(400, 'Duplicate email within this file.');
        seen.add(key); normalized.push(data);
      }
    } catch (err) { errors.push({ row: index + 2, message: err.message }); }
  });
  if (!errors.length) {
    for (let index = 0; index < normalized.length; index++) {
      const item = normalized[index];
      const column = type === 'books' ? 'isbn' : 'email';
      const value = type === 'books' ? item.isbn : item.email;
      const table = type === 'books' ? 'books' : 'members';
      const { rows: [existing] } = await q(`SELECT 1 AS found FROM ${table} WHERE user_id = $1 AND ${column} = $2 LIMIT 1`, [uid, value]);
      if (existing) errors.push({ row: index + 2, message: `${type === 'books' ? 'ISBN' : 'Email'} already exists in the library.` });
    }
  }
  if (errors.length) return res.status(422).json({ message: 'Nothing was imported. Correct every row and try again.', errors });
  const inserted = await withTransaction(async client => {
    let count = 0;
    for (const data of normalized) {
      if (type === 'books') {
        const { rows: [created] } = await q(
          'INSERT INTO books (user_id,isbn,title,publisher,publication_year,category,shelf_location,total_copies) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING book_id',
          [uid, data.isbn, data.title, data.publisher, data.publication_year, data.category, data.shelf_location, data.total_copies],
          client
        );
        const ids = await ensureAuthorIds(data.authors, client, uid);
        for (const authorId of ids) await q('INSERT INTO book_authors (book_id,author_id) VALUES ($1,$2)', [created.book_id, authorId], client);
      } else {
        await q(
          'INSERT INTO members (user_id,full_name,email,phone_no,address,joined_on,status) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [uid, data.full_name, data.email, data.phone_no, data.address, data.joined_on, data.status],
          client
        );
      }
      count++;
    }
    await logActivity('Data imported', `Imported ${count} ${type} records.`, type, null, client, uid);
    return count;
  });
  res.status(201).json({ imported: inserted, message: `${inserted} ${type} records imported successfully.` });
}));

// Per-account database export: JSON or PostgreSQL INSERT backup
const EXPORT_TABLES = ['authors', 'books', 'book_authors', 'members', 'issues', 'fines', 'reservations', 'activity_logs'];
async function exportTableRows(table, uid) {
  if (table === 'book_authors') {
    const { rows } = await q(
      'SELECT ba.* FROM book_authors ba JOIN books b ON b.book_id = ba.book_id WHERE b.user_id = $1',
      [uid]
    );
    return rows;
  }
  const { rows } = await q(`SELECT * FROM ${table} WHERE user_id = $1`, [uid]);
  return rows;
}
app.get('/api/export/json', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const entries = await Promise.all(EXPORT_TABLES.map(async table => [table, await exportTableRows(table, uid)]));
  const data = Object.fromEntries(entries);
  res.setHeader('Content-Disposition', 'attachment; filename="fieldnote-library-backup.json"');
  res.json({ exported_at: new Date().toISOString(), provider: 'supabase-postgres', data });
}));

app.get('/api/export/sql', asyncRoute(async (req, res) => {
  const uid = req.user.uid;
  const schema = fs.readFileSync(path.join(__dirname, 'db', 'schema.sql'), 'utf8');
  let output = `-- Fieldnote Library Supabase/PostgreSQL backup\n-- Exported ${new Date().toISOString()}\n\n${schema}\n`;
  const entries = await Promise.all(EXPORT_TABLES.map(async table => [table, await exportTableRows(table, uid)]));
  for (const [table, rows] of entries) {
    if (!rows.length) continue;
    const columns = Object.keys(rows[0]);
    output += `\n-- ${table}\n`;
    for (const row of rows) {
      output += `INSERT INTO "${table}" (${columns.map(c => `"${c}"`).join(', ')}) VALUES (${columns.map(c => pgSqlValue(row[c])).join(', ')});\n`;
    }
  }
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="fieldnote-library-backup.sql"');
  res.send(output);
}));

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((err, req, res, next) => {
  console.error(`[${new Date().toISOString()}]`, err);
  if (err && err.code === '23505') return res.status(409).json({ message: 'A record with that unique value already exists. Check the ISBN, email, or author name.' });
  if (err && err.code === '23503') return res.status(400).json({ message: 'A linked record does not exist. Refresh the page and try again.' });
  if (err && err.code === '42P01') return res.status(503).json({ message: 'Database tables are missing. Run db/schema.sql in your Supabase SQL Editor first.' });
  const status = err.status || 500;
  res.status(status).json({
    message: status >= 500 ? 'Database or server error. Check your Supabase DATABASE_URL and terminal logs.' : err.message,
    ...(err.details ? { details: err.details } : {})
  });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Fieldnote Library is running at http://localhost:${PORT}`));
}
module.exports = { app, pool, addDays, dayDiff, sqlValue, validateBook, validateMember };
