const test = require('node:test');
const assert = require('node:assert/strict');
const { addDays, dayDiff, calculateFine, sqlValue, validateBook, validateMember } = require('../lib/logic');

test('addDays crosses month and year boundaries', () => {
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
});

test('dayDiff returns zero for early/on-time returns', () => {
  assert.equal(dayDiff('2026-12-10', '2026-12-08'), 0);
  assert.equal(dayDiff('2026-12-10', '2026-12-10'), 0);
});

test('dayDiff calculates overdue days', () => {
  assert.equal(dayDiff('2026-12-10', '2026-12-13'), 3);
});

test('book validation accepts multiple authors from a delimited CSV cell', () => {
  const book = validateBook({isbn:'9780000000001',title:'Test Book',publisher:'Press',publication_year:2024,category:'Fiction',shelf_location:'A-01',total_copies:2,authors:'Writer One; Writer Two'});
  assert.deepEqual(book.authors, ['Writer One','Writer Two']);
});

test('book validation rejects missing authors', () => {
  assert.throws(() => validateBook({isbn:'9780000000001',title:'Test Book',publisher:'Press',publication_year:2024,category:'Fiction',shelf_location:'A-01',total_copies:1,authors:''}), /Add at least one author/);
});

test('member validation normalizes email and validates status', () => {
  const member = validateMember({full_name:'Example Member',email:'MEMBER@EXAMPLE.COM',phone_no:'9876543210',address:'Bengaluru',joined_on:'2026-12-09',status:'Active'});
  assert.equal(member.email, 'member@example.com');
});

test('SQL export escapes single quotes', () => {
  assert.equal(sqlValue("O'Brian"), "'O\\'Brian'");
  assert.equal(sqlValue(null), 'NULL');
});


test('fine assessment uses ₹5 per overdue day and caps at ₹500', () => {
  assert.deepEqual(calculateFine('2026-12-10','2026-12-13'), { overdueDays:3, amount:15 });
  assert.deepEqual(calculateFine('2026-12-10','2027-04-30'), { overdueDays:141, amount:500 });
});

test('member validation requires joined date and account status', () => {
  assert.throws(() => validateMember({full_name:'Example Member',email:'member@example.com',phone_no:'9876543210',address:'Bengaluru'}), /Joined on/);
});

test('member validation requires exactly 10 digits for phone number', () => {
  const base = {full_name:'Example Member',email:'member@example.com',address:'Bengaluru',joined_on:'2026-12-09',status:'Active'};
  assert.throws(() => validateMember({...base, phone_no:'123456789'}), /exactly 10 digits/);
  assert.throws(() => validateMember({...base, phone_no:'12345678901'}), /exactly 10 digits/);
  assert.throws(() => validateMember({...base, phone_no:'98765abc10'}), /exactly 10 digits/);
  assert.equal(validateMember({...base, phone_no:'9876543210'}).phone_no, '9876543210');
});
