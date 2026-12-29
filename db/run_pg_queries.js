#!/usr/bin/env node
'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

// Keep DATE columns formatted as YYYY-MM-DD
types.setTypeParser(1082, val => val);

const connectionString = (process.env.DATABASE_URL || '').trim();
if (!connectionString) {
  console.error('Error: DATABASE_URL is missing in .env');
  process.exit(1);
}

const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false }
});

function printTable(rows) {
  if (!rows || !rows.length) {
    console.log('(0 rows)\n');
    return;
  }
  const cols = Object.keys(rows[0]);
  const widths = cols.map(c =>
    Math.max(c.length, ...rows.map(r => String(r[c] ?? 'NULL').length))
  );
  const sep = widths.map(w => '-'.repeat(w + 2)).join('+');
  const fmtRow = obj =>
    cols.map((c, i) => ' ' + String(obj[c] ?? 'NULL').padEnd(widths[i]) + ' ').join('|');

  console.log(cols.map((c, i) => ' ' + c.padEnd(widths[i]) + ' ').join('|'));
  console.log(sep);
  rows.forEach(r => console.log(fmtRow(r)));
  console.log(`(${rows.length} row${rows.length === 1 ? '' : 's'})\n`);
}

const QUERIES = [
  {
    num: 1,
    title: 'Query 1 (INSERT): Add a new pending book reservation',
    sql: `INSERT INTO reservations (book_id, member_id, reservation_date, pickup_deadline, expiry_date, status)
VALUES (3, 1, '2026-12-06', '2026-12-09', '2026-12-10', 'Pending')
RETURNING reservation_id, book_id, member_id, reservation_date, status;`,
    mutate: true
  },
  {
    num: 2,
    title: 'Query 2 (UPDATE + Automatic Fine Trigger): Return overdue issue_id = 12',
    sql: `UPDATE issues SET return_date = '2026-12-06' WHERE issue_id = 12;
SELECT fine_id, issue_id, overdue_days, amount, status, assessed_on
FROM fines WHERE issue_id = 12;`,
    mutate: true,
    multi: [
      `UPDATE issues SET return_date = '2026-12-06' WHERE issue_id = 12;`,
      `SELECT fine_id, issue_id, overdue_days, amount, status, assessed_on FROM fines WHERE issue_id = 12;`
    ]
  },
  {
    num: 3,
    title: 'Query 3 (DELETE): Remove cancelled reservations',
    sql: `DELETE FROM reservations WHERE status = 'Cancelled'
RETURNING reservation_id, book_id, member_id, status;`,
    mutate: true
  },
  {
    num: 4,
    title: 'Query 4 (3-Table INNER JOIN + LEFT JOIN): Circulation ledger',
    sql: `SELECT i.issue_id, m.full_name AS member_name, b.title AS book_title,
       i.issue_date, i.due_date, i.return_date, COALESCE(f.amount, 0) AS fine_amount
FROM issues i
INNER JOIN members m ON i.member_id = m.member_id
INNER JOIN books   b ON i.book_id   = b.book_id
LEFT  JOIN fines   f ON f.issue_id  = i.issue_id
ORDER BY i.issue_id LIMIT 6;`
  },
  {
    num: 5,
    title: 'Query 5 (INNER JOIN + LEFT JOIN + STRING_AGG): Books with co-authors & available_copies',
    sql: `SELECT b.book_id, b.title,
       STRING_AGG(DISTINCT a.author_name, ', ' ORDER BY a.author_name) AS authors,
       b.total_copies,
       GREATEST(b.total_copies - COUNT(DISTINCT CASE WHEN i.return_date IS NULL THEN i.issue_id END), 0) AS available_copies
FROM books b
INNER JOIN book_authors ba ON b.book_id   = ba.book_id
INNER JOIN authors      a  ON ba.author_id = a.author_id
LEFT  JOIN issues       i  ON b.book_id   = i.book_id
GROUP BY b.book_id, b.title, b.total_copies
ORDER BY b.book_id LIMIT 6;`
  },
  {
    num: 6,
    title: 'Query 6 (Scalar Subquery): Unpaid fines above average fine amount',
    sql: `SELECT f.fine_id, f.issue_id, m.full_name, f.amount, f.status
FROM fines f
INNER JOIN issues  i ON f.issue_id  = i.issue_id
INNER JOIN members m ON i.member_id = m.member_id
WHERE f.status = 'Unpaid'
  AND f.amount > (SELECT AVG(amount) FROM fines);`
  },
  {
    num: 7,
    title: 'Query 7 (NOT IN Subquery): Catalog titles never issued to any member',
    sql: `SELECT book_id, isbn, title, category, total_copies
FROM books
WHERE book_id NOT IN (SELECT DISTINCT book_id FROM issues);`
  },
  {
    num: 8,
    title: 'Query 8 (Aggregate GROUP BY + HAVING): Category circulation summary',
    sql: `SELECT b.category,
       COUNT(DISTINCT b.book_id) AS title_count,
       SUM(b.total_copies) AS total_copies,
       COUNT(DISTINCT i.issue_id) AS total_issues
FROM books b
LEFT JOIN issues i ON i.book_id = b.book_id
GROUP BY b.category
HAVING COUNT(DISTINCT b.book_id) >= 1
ORDER BY total_issues DESC, total_copies DESC;`
  },
  {
    num: 9,
    title: 'Query 9 (EXPLAIN ANALYZE): Query optimisation with idx_issues_due',
    sql: `EXPLAIN ANALYZE
SELECT i.issue_id, b.title, m.full_name, i.due_date
FROM issues i
INNER JOIN books   b ON i.book_id   = b.book_id
INNER JOIN members m ON i.member_id = m.member_id
WHERE i.return_date IS NULL AND i.due_date < CURRENT_DATE;`
  }
];

async function ensureSeedAndTrigger(forceSeed) {
  const { rows: [cnt] } = await pool.query('SELECT COUNT(*)::int AS c FROM books');
  if (forceSeed || cnt.c === 0) {
    console.log('Seeding sample data from db/seed.sql into Supabase PostgreSQL...');
    const seedSql = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');
    await pool.query(seedSql);
  }
  const trigSql = fs.readFileSync(path.join(__dirname, 'triggers_procedures.sql'), 'utf8');
  await pool.query(trigSql);
  await pool.query(`
    DROP TRIGGER IF EXISTS trg_calculate_fine_on_return ON issues;
    CREATE TRIGGER trg_calculate_fine_on_return
    AFTER UPDATE OF return_date ON issues
    FOR EACH ROW EXECUTE FUNCTION fn_calculate_fine_on_return();
  `);
}

async function runOne(q) {
  console.log(`\n=== ${q.title} ===`);
  console.log(`postgres=> ${q.sql.replace(/\n/g, '\npostgres-> ')}\n`);

  const client = await pool.connect();
  try {
    // Wrap mutating demo queries in BEGIN/ROLLBACK so re-running stays clean
    if (q.mutate) await client.query('BEGIN');
    if (q.multi) {
      let res;
      for (const stmt of q.multi) res = await client.query(stmt);
      printTable(res.rows);
    } else {
      const res = await client.query(q.sql);
      if (q.num === 9) {
        res.rows.forEach(r => console.log(r['QUERY PLAN']));
        console.log('');
      } else {
        printTable(res.rows);
      }
    }
    if (q.mutate) await client.query('ROLLBACK');
  } finally {
    client.release();
  }
}

(async () => {
  const args = process.argv.slice(2);
  const forceSeed = args.includes('--seed');
  const pick = args.find(a => !a.startsWith('--')) || 'all';

  try {
    const { rows: [ver] } = await pool.query('SELECT version()');
    console.log(`Connected: ${ver.version.split(',')[0]}`);
    await ensureSeedAndTrigger(forceSeed);

    if (pick === 'all') {
      for (const q of QUERIES) await runOne(q);
    } else {
      const n = Number(pick);
      const q = QUERIES.find(x => x.num === n);
      if (!q) {
        console.error('Usage: node db/run_pg_queries.js [all | 1..9] [--seed]');
        process.exit(1);
      }
      await runOne(q);
    }
  } catch (err) {
    console.error('PostgreSQL error:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
