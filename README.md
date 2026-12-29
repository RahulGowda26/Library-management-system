# Fieldnote — Library Management System

Fieldnote is a full-stack, PostgreSQL/Supabase-backed library desk and self-service web application for managing book catalogs, authors, members, circulation (issues, returns, renewals), overdue fines, reservations, bulk imports, analytics reports, and per-account backups.

It is designed around a calm, light-mode editorial workspace: deep forest-green navigation (`#0E463C`), warm cream surfaces (`#FAF5EE`), crisp cards (`#FDFBF8` / `#FFFFFF`), restrained terracotta accents (`#E8653F`), Playfair Display serif headings, Plus Jakarta Sans UI typography, and DM Mono for identifiers and figures.

---

## Features

### Authentication & Multi-Tenant Account Isolation
- Real staff and member authentication backed by the `staff_users` table in PostgreSQL.
- Passwords hashed with Node.js `crypto.scryptSync` and per-user random salts.
- Signed HTTP-only session cookies (`fieldnote_session`) using HMAC-SHA256.
- Complete **per-account data isolation** (`user_id` scoping):
  - Each Librarian/Admin manages their own independent catalog, authors, members, loans, fines, reservations, activity log, reports, and JSON/SQL exports.
  - Unique constraints are scoped per admin account (`(user_id, isbn)`, `(user_id, author_name)`, `(user_id, email)`), so different admins can maintain identical ISBNs, authors, or member emails without conflicts.
- **Member Self-Service Portal**:
  - Members only see books from the admin(s) who registered their email address.
  - If two or more admins register the same member email, books from all of those admins are shown—never books from unregistered admins.
  - Reservations placed by a member route directly to the book's owning admin account.

### Librarian Dashboard & Operations
- **Live KPIs**: catalog titles, total copies, active loans, overdue returns, unpaid fines, and registered members.
- **Circulation Trend & Top Categories** overview.
- **Right-side Loan Inspector**: quick overview of selected loans, one-click return with overdue fine preview, +7-day renewal, print-ready circulation slip, and quick issue form.
- **Global Search (`⌘K` / `Ctrl+K`)** across titles, ISBNs, authors, members, emails, and IDs.
- **Parallelized API queries** (`Promise.all`) for responsive tab switching against remote Supabase/PostgreSQL databases.

### Catalog, Authors & Members
- **Books**: Unique ISBN (per account), title, publisher, publication year (`1000–2150`), category, shelf location, total copies, and multiple authors. Live availability is calculated from total copies minus unreturned loans.
- **Authors**: Reusable across multiple titles; author detail drawer supports linking existing catalog titles.
- **Members**: Unique email (per account), **strict 10-digit mobile number validation** (enforced on both client and server), address, join date, and status (`Active`, `Suspended`, `Expired`).
- **Referential Integrity Guards**: Books/members with circulation or reservation history cannot be deleted (clear `409 Conflict` message returned); authors linked to books cannot be deleted until unlinked.

### Circulation, Fines, Reservations & Reports
- **Circulation Ledger**: Filter by `All`, `Active`, `Overdue`, or `Returned`. Server-side checks prevent issuing to non-active members or when no copy is available.
- **Automated Fine Calculation**: Overdue returns accrue **₹5/day**, capped at **₹500**, backed by both application logic and a PostgreSQL trigger (`fn_calculate_fine_on_return`) with `ON CONFLICT (issue_id) DO UPDATE`. Fines can be marked paid at return time or later (`Paid` / `Waived`).
- **Reservations**: Tracks `Pending`, `Fulfilled`, `Cancelled`, and `Expired` statuses with pickup deadlines and expiry dates. Pending reservations convert directly into active loans.
- **Aggregate Reports (`GROUP BY ... HAVING`)**: Category inventory & loan volume, top borrowers, fine status breakdown, and prolific authors.
- **Activity Log**: Timestamped audit trail per account for catalog, member, circulation, fine, reservation, import, and registration events.

### Imports & Backups
- **All-or-nothing CSV/JSON import** for books and members (up to 1,000 rows per file). Any validation error or duplicate rolls back the entire batch and returns row-numbered errors.
- **Per-account JSON backup** (`GET /api/export/json`).
- **Per-account SQL backup** (`GET /api/export/sql`) including `db/schema.sql` and escaped `INSERT` statements.

---

## Tech Stack

- **Runtime**: Node.js 20+
- **Backend**: Express 4 (`server.js`)
- **Database**: PostgreSQL 15+ / Supabase (`pg`)
- **Frontend**: Vanilla HTML5, CSS3, and ES JavaScript (no build step required)
- **Validation & Business Logic**: `lib/logic.js`
- **Testing**: Built-in Node.js test runner (`node:test`)

---

## Project Structure

```text
library-management-system/
├── db/
│   ├── schema.sql                # PostgreSQL tables, constraints, and indexes
│   ├── triggers_procedures.sql   # updated_at trigger, fine trigger, sp_issue_book procedure
│   ├── seed.sql                  # Optional sample seed data
│   └── run_pg_queries.js         # Utility script to inspect DB queries
├── lib/
│   └── logic.js                  # Shared validation, date math, fine calculation, SQL escaping
├── public/
│   ├── index.html                # App shell, navigation, popovers, Google Fonts
│   ├── styles.css                # Editorial light-mode design system & responsive layout
│   └── app.js                    # SPA views, drawers, modals, forms, search, import UI
├── tests/
│   ├── helpers.test.js           # Unit tests for validation, dates, fines, SQL escaping
│   └── integration.test.js       # Integration tests for auth, reports, and edge cases
├── .env.example                  # Environment variable template
├── package.json
└── server.js                     # Express API server & static file host
```

---

## Getting Started

### 1. Prerequisites
- **Node.js** 20 or newer
- **PostgreSQL 15+** or a **Supabase** project
- **npm**

### 2. Clone & Install
```bash
git clone https://github.com/RahulGowda26/Library-management-system.git
cd Library-management-system
npm install
```

### 3. Configure Environment Variables
Copy the example environment file and add your database credentials:
```bash
cp .env.example .env
```

Edit `.env`:
```env
PORT=3000
SESSION_SECRET=replace-with-a-long-random-secret
DATABASE_URL=postgresql://postgres.YOUR_PROJECT_REF:YOUR_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres
```

> **Security**: Never commit `.env` or share real database passwords.

### 4. Set Up the Database
Run the schema and triggers/procedures against your PostgreSQL database (or paste them into **Supabase Dashboard → SQL Editor → Run**):
1. `db/schema.sql` — creates all 9 tables (`staff_users`, `authors`, `books`, `book_authors`, `members`, `issues`, `fines`, `reservations`, `activity_logs`) with per-account `user_id` scoping and constraints.
2. `db/triggers_procedures.sql` — installs `fn_touch_updated_at()`, `fn_calculate_fine_on_return()`, and `sp_issue_book()`.
3. *(Optional)* `db/seed.sql` — inserts sample records if desired.

### 5. Run the Application
```bash
npm start
```
Or with automatic reload during development:
```bash
npm run dev
```
Open **http://localhost:3000** in your browser and create your first **Librarian** account (and optionally a **Member** account using an email registered by that Librarian).

---

## Scripts & Testing

| Command | Description |
|---|---|
| `npm start` | Start the Express server on `PORT` (default `3000`) |
| `npm run dev` | Start the server with `node --watch` |
| `npm run check` | Run JavaScript syntax checks on `server.js` and `public/app.js` |
| `npm test` | Run unit and integration tests (`node --test tests/*.test.js`) |

---

## Key API Endpoints

| Group | Endpoints |
|---|---|
| Health | `GET /api/health` |
| Auth | `GET /api/auth/me`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout` |
| Member Portal | `GET /api/member/dashboard`, `POST /api/member/reservations` |
| Dashboard & Search | `GET /api/dashboard`, `GET /api/search?q=...`, `GET /api/activity`, `GET /api/reports` |
| Books | `GET /api/books`, `GET /api/books/:id`, `POST /api/books`, `PUT /api/books/:id`, `DELETE /api/books/:id` |
| Authors | `GET /api/authors`, `GET /api/authors/:id`, `POST /api/authors`, `POST /api/authors/:id/books`, `PUT /api/authors/:id`, `DELETE /api/authors/:id` |
| Members | `GET /api/members`, `GET /api/members/:id`, `POST /api/members`, `PUT /api/members/:id`, `DELETE /api/members/:id` |
| Circulation | `GET /api/issues`, `GET /api/issues/:id`, `POST /api/issues`, `POST /api/issues/:id/return`, `POST /api/issues/:id/renew` |
| Fines | `GET /api/fines`, `PATCH /api/fines/:id` |
| Reservations | `GET /api/reservations`, `POST /api/reservations`, `POST /api/reservations/:id/fulfil`, `PATCH /api/reservations/:id` |
| Import & Export | `POST /api/import/:type`, `GET /api/export/json`, `GET /api/export/sql` |

---

## Import Formats

### Books CSV Headers
```csv
isbn,title,publisher,publication_year,category,shelf_location,total_copies,authors
```
Separate multiple authors with semicolons (e.g., `Author One; Author Two`). JSON imports accept an array of objects with `authors` as an array of strings.

### Members CSV Headers
```csv
full_name,email,phone_no,address,joined_on,status
```
- `phone_no`: must be **exactly 10 digits** (`0–9`).
- `joined_on`: `YYYY-MM-DD`.
- `status`: `Active`, `Suspended`, or `Expired`.

---

## License

This project is provided for educational and practical library management use.
