'use strict';

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
const asInt = (v, label, min = 0, max = 2147483647) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} must be a whole number between ${min} and ${max}.`);
  return n;
};
const required = (v, label, max = 255) => {
  const s = String(v ?? '').trim();
  if (!s) throw new HttpError(400, `${label} is required.`);
  if (s.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer.`);
  return s;
};
const validDate = (v, label) => {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new HttpError(400, `${label} must be a valid date.`);
  const d = new Date(`${s}T00:00:00Z`);
  if (d.toISOString().slice(0, 10) !== s) throw new HttpError(400, `${label} must be a valid date.`);
  return s;
};
const addDays = (date, days) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const dayDiff = (from, to) => Math.max(0, Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000));
const calculateFine = (dueDate, returnDate) => { const overdueDays = dayDiff(dueDate, returnDate); return { overdueDays, amount: Math.min(overdueDays * 5, 500) }; };
const normalizeStatus = (v, choices, label) => {
  const value = String(v ?? '').trim();
  if (!choices.includes(value)) throw new HttpError(400, `${label} must be one of: ${choices.join(', ')}.`);
  return value;
};
function validateBook(body) {
  const isbn = required(body.isbn, 'ISBN', 20);
  const title = required(body.title, 'Title', 255);
  const publisher = required(body.publisher, 'Publisher', 180);
  const publication_year = asInt(body.publication_year, 'Publication year', 1000, 2150);
  const category = required(body.category, 'Category', 100);
  const shelf_location = required(body.shelf_location, 'Shelf location', 80);
  const total_copies = asInt(body.total_copies, 'Total copies', 0, 65535);
  const authors = Array.isArray(body.authors) ? body.authors.map(x => String(x).trim()).filter(Boolean) : String(body.authors || '').split(/[;,|]/).map(x => x.trim()).filter(Boolean);
  if (!authors.length) throw new HttpError(400, 'Add at least one author.');
  return { isbn, title, publisher, publication_year, category, shelf_location, total_copies, authors };
}
function validateMember(body) {
  const full_name = required(body.full_name, 'Full name', 180);
  const email = required(body.email, 'Email', 190).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  const phone_no = required(body.phone_no, 'Phone number', 30);
  if (!/^\d{10}$/.test(phone_no)) throw new HttpError(400, 'Phone number must be exactly 10 digits.');
  const address = required(body.address, 'Address', 500);
  const joined_on = validDate(body.joined_on, 'Joined on');
  const status = normalizeStatus(body.status, ['Active', 'Suspended', 'Expired'], 'Member status');
  return { full_name, email, phone_no, address, joined_on, status };
}
function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (value instanceof Date) value = value.toISOString().slice(0, 19).replace('T',' ');
  return `'${String(value).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\0/g,'\\0').replace(/\n/g,'\\n').replace(/\r/g,'\\r')}'`;
}

module.exports = { HttpError, asInt, required, validDate, addDays, dayDiff, calculateFine, normalizeStatus, validateBook, validateMember, sqlValue };
