# Fieldnote — Library Management System

A practical, MySQL-backed library desk application for catalog management, members, circulation, fines, reservations, imports, and backups.

The interface intentionally uses an editorial library-workspace visual language: warm off-white surfaces, deep green-black navigation, restrained terracotta accents, readable serif headings, and compact working tables. It avoids dashboard gradients, excessive rounded cards, and decorative filler.

## Stack

- Node.js 20+
- Express 4
- MySQL 8.0+
- Plain HTML, CSS, and JavaScript (no frontend build step)

## 1. Requirements

Install:

- Node.js 20 or newer
- MySQL 8.0 or newer
- npm (included with Node.js)

Check versions:

```bash
node --version
npm --version
mysql --version
```

## 2. Create the database

Start the MySQL service, then run the schema from the project directory:

```bash
mysql -u root -p < db/schema.sql
```

The script creates `library_management_db` and all eight tables. It does not insert fictional records. You can add real library records through the app or import a prepared file.

## 3. Configure the connection

Copy the example environment file:

```bash
cp .env.example .env
```

Edit `.env` and enter your local MySQL credentials:

```env
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=library_management_db
```

Do not commit `.env` or share your database password.

## 4. Install and run

```bash
npm install
npm start
```

Open:

```text
http://localhost:3000
```

For development with automatic server restarts:

```bash
npm run dev
```

The top-right search works across titles, ISBNs, author names, member names, emails, and record IDs. The `⌘ K` hint also works with Ctrl+K on Windows/Linux.

## Features

### Librarian dashboard

- Counts for titles, total copies, active loans, overdue loans, total unpaid fines, and members.
- Issue panel with searchable member and book suggestions, account status, active loan count, shelf location, available copy count, 7/14/21-day loan durations, and calculated due date.
- Server-side checks prevent issuing to suspended/expired members and issuing when no copy is available.
- Return panel calculates overdue days and fines at ₹5 per day, capped at ₹500; the fine can be marked paid during return.
- Quick add tabs for a book (including multiple authors), author, and member.
- Active loan table with return, +7-day renewal, and print-slip actions.
- Recent activity feed.

### Catalog and people

- Books include unique ISBN, title, publisher, publication year, category, shelf location, total copies, and one or more authors.
- Availability is calculated as total copies minus unreturned loans.
- Authors can be shared by multiple books. Adding a book reuses existing author names and creates new author records when needed; an author detail drawer can also link an existing catalog title.
- Members have unique email addresses and Active, Suspended, or Expired account status.
- Detail drawers show book/member/author information and related circulation history.
- A book with issue history cannot be deleted. A member with issue history cannot be deleted. Authors linked to books cannot be deleted. Use account status or set copies to zero when a record should no longer be used.

### Circulation, fines, and reservations

- Circulation ledger filters: All, Active, Overdue, Returned.
- Renewals extend the current due date by seven days.
- Fines ledger tracks Unpaid, Paid, and Waived status and payment dates; fine rows also have a print-slip action.
- Reservations track Pending, Fulfilled, Cancelled, and Expired, including reservation date, pickup deadline, and expiry date.
- Expired pending reservations are marked Expired when the reservation register is opened.
- A pending reservation can be converted into an issue when the member is active and a copy is available.

### Imports and backups

- CSV and JSON import for books and members.
- Import validation checks required fields, field formats, duplicate ISBNs/emails inside the file, and duplicates already in the database.
- An import is all-or-nothing: if any row is invalid, the API returns row-numbered errors and inserts nothing.
- CSV template buttons generate starter files.
- JSON backup includes all library tables.
- SQL backup includes the schema and INSERT statements for all library tables.

## Import formats

### Books CSV headers

```csv
isbn,title,publisher,publication_year,category,shelf_location,total_copies,authors
```

For multiple authors, separate names with semicolons, for example: `Author One; Author Two`.

Books JSON can be an array of objects. `authors` can be an array of strings:

```json
[
  {
    "isbn": "9780000000001",
    "title": "Example Title",
    "publisher": "Example Publisher",
    "publication_year": 2024,
    "category": "Fiction",
    "shelf_location": "A-01",
    "total_copies": 2,
    "authors": ["Author One", "Author Two"]
  }
]
```

### Members CSV headers

```csv
full_name,email,phone_no,address,joined_on,status
```

Status must be `Active`, `Suspended`, or `Expired`. Dates must use `YYYY-MM-DD`.

Members JSON can be an array of objects with the same field names.

A JSON object containing a `records` array is accepted as well.

## Fine calculation

For a return date later than the due date:

```text
overdue_days = return_date - due_date
fine = min(overdue_days × ₹5, ₹500)
```

The fine is created only when overdue days are greater than zero. A fine can be settled during return or later in the Fines Ledger. The payment date is saved when marked Paid. A waived fine remains in the ledger for audit history.

## API overview

| Area | Main endpoints |
|---|---|
| Dashboard | `GET /api/dashboard` |
| Global search | `GET /api/search?q=...` |
| Books | `GET/POST /api/books`, `GET/PUT/DELETE /api/books/:id` |
| Authors | `GET/POST /api/authors`, `GET/PUT/DELETE /api/authors/:id` |
| Members | `GET/POST /api/members`, `GET/PUT/DELETE /api/members/:id` |
| Circulation | `GET /api/issues`, `POST /api/issues`, `POST /api/issues/:id/return`, `POST /api/issues/:id/renew` |
| Fines | `GET /api/fines`, `PATCH /api/fines/:id` |
| Reservations | `GET/POST /api/reservations`, `POST /api/reservations/:id/fulfil`, `PATCH /api/reservations/:id` |
| Activity | `GET /api/activity` |
| Imports | `POST /api/import/books`, `POST /api/import/members` |
| Backups | `GET /api/export/json`, `GET /api/export/sql` |
| Health | `GET /api/health` |

## Database tables

- `books`
- `authors`
- `book_authors`
- `members`
- `issues`
- `fines`
- `reservations`
- `activity_logs`

InnoDB foreign keys protect circulation history. Issue and return operations use database transactions; book rows are locked while available stock is checked to avoid two concurrent checkouts taking the same last copy.

## Verification

Run the built-in checks:

```bash
npm run check
npm test
```

`npm run check` checks JavaScript syntax. The unit tests cover date and validation helpers. A full end-to-end test requires a running MySQL instance with the schema loaded.

## Important deployment notes

This is a local/college-project starting point, not a hardened public deployment. Before exposing it to the internet, add staff authentication and role permissions, CSRF protection, HTTPS, request rate limits, secure session handling, audit access controls, and automated database backups. Do not make the database publicly accessible.
# Fieldnote
