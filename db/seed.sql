-- Fieldnote Library Management System — Sample Data Seed (Supabase / PostgreSQL)
-- Preserves staff_users so existing staff accounts remain intact.

BEGIN;

TRUNCATE TABLE activity_logs, fines, reservations, issues, book_authors, books, authors, members
RESTART IDENTITY CASCADE;

-- 12 Authors
INSERT INTO authors (author_name) VALUES
  ('Abraham Silberschatz'),
  ('Henry F. Korth'),
  ('S. Sudarshan'),
  ('Thomas H. Cormen'),
  ('Charles E. Leiserson'),
  ('Andrew S. Tanenbaum'),
  ('Ramez Elmasri'),
  ('Shamkant B. Navathe'),
  ('Martin Kleppmann'),
  ('Robert C. Martin'),
  ('A. P. J. Abdul Kalam'),
  ('Sudha Murty');

-- 12 Books
INSERT INTO books (isbn, title, publisher, publication_year, category, shelf_location, total_copies) VALUES
  ('978-0078022159', 'Database System Concepts',              'McGraw-Hill',        2019, 'Computer Science', 'CS-A1', 5),
  ('978-0262046305', 'Introduction to Algorithms',            'MIT Press',          2022, 'Computer Science', 'CS-A2', 4),
  ('978-0133591620', 'Modern Operating Systems',              'Pearson',            2014, 'Computer Science', 'CS-B1', 3),
  ('978-0133970777', 'Fundamentals of Database Systems',      'Pearson',            2015, 'Computer Science', 'CS-A3', 4),
  ('978-1449373320', 'Designing Data-Intensive Applications', 'O''Reilly Media',    2017, 'Software Eng',     'SE-C1', 3),
  ('978-0132350884', 'Clean Code',                            'Prentice Hall',      2008, 'Software Eng',     'SE-C2', 6),
  ('978-0132126953', 'Computer Networks',                     'Pearson',            2011, 'Computer Science', 'CS-B2', 3),
  ('978-8173711466', 'Wings of Fire',                         'Universities Press', 1999, 'Biography',        'BG-D1', 5),
  ('978-0143333623', 'Wise and Otherwise',                    'Penguin India',      2002, 'Literature',       'LT-E1', 4),
  ('978-0134494166', 'Clean Architecture',                    'Prentice Hall',      2017, 'Software Eng',     'SE-C3', 2),
  ('978-0143065883', 'Dollar Bahu',                           'Penguin India',      2007, 'Literature',       'LT-E2', 3),
  ('978-0143424123', 'Ignited Minds',                         'Penguin India',      2002, 'Biography',        'BG-D2', 4);

-- 16 Book-Author Mappings
INSERT INTO book_authors (author_id, book_id) VALUES
  (1, 1), (2, 1), (3, 1),
  (4, 2), (5, 2),
  (6, 3),
  (7, 4), (8, 4),
  (9, 5),
  (10, 6),
  (6, 7),
  (11, 8),
  (12, 9),
  (10, 10),
  (12, 11),
  (11, 12);

-- 12 Members
INSERT INTO members (full_name, email, phone_no, address, joined_on, status) VALUES
  ('Aarav Sharma',    'aarav.sharma@college.edu',    '9845011223', 'Indiranagar, Bengaluru',     '2025-08-01', 'Active'),
  ('Diya Nair',       'diya.nair@college.edu',       '9845022334', 'Jayanagar, Bengaluru',       '2025-08-05', 'Active'),
  ('Rohan Kulkarni',  'rohan.kulkarni@college.edu',  '9845033445', 'Malleshwaram, Bengaluru',    '2025-08-10', 'Active'),
  ('Ananya Rao',      'ananya.rao@college.edu',      '9845044556', 'Koramangala, Bengaluru',     '2025-08-12', 'Active'),
  ('Karthik Hegde',   'karthik.hegde@college.edu',   '9845055667', 'Rajajinagar, Bengaluru',     '2025-09-01', 'Active'),
  ('Meera Iyer',      'meera.iyer@college.edu',      '9845066778', 'BTM Layout, Bengaluru',      '2025-09-04', 'Active'),
  ('Siddharth Verma', 'siddharth.verma@college.edu', '9845077889', 'Whitefield, Bengaluru',      '2025-09-15', 'Active'),
  ('Priya Deshmukh',  'priya.deshmukh@college.edu',  '9845088990', 'HSR Layout, Bengaluru',      '2025-10-01', 'Active'),
  ('Nikhil Gowda',    'nikhil.gowda@college.edu',    '9845099001', 'Yelahanka, Bengaluru',       '2025-10-12', 'Suspended'),
  ('Sneha Patil',     'sneha.patil@college.edu',     '9845110011', 'Basavanagudi, Bengaluru',    '2025-11-01', 'Active'),
  ('Vikram Joshi',    'vikram.joshi@college.edu',    '9845121122', 'Hebbal, Bengaluru',          '2025-11-10', 'Active'),
  ('Kavya Menon',     'kavya.menon@college.edu',     '9845132233', 'Electronic City, Bengaluru', '2026-01-05', 'Active');

-- 15 Issues
INSERT INTO issues (book_id, member_id, issue_date, due_date, return_date) VALUES
  (1,  1,  '2026-09-01', '2026-09-15', '2026-09-14'),
  (2,  2,  '2026-09-05', '2026-09-19', '2026-09-25'),
  (3,  3,  '2026-09-10', '2026-09-24', '2026-09-20'),
  (4,  1,  '2026-09-15', '2026-09-29', '2026-10-11'),
  (5,  4,  '2026-10-01', '2026-10-15', '2026-10-15'),
  (6,  5,  '2026-10-03', '2026-10-17', '2026-10-27'),
  (7,  6,  '2026-10-10', '2026-10-24', '2026-10-22'),
  (8,  7,  '2026-10-12', '2026-10-26', '2026-11-15'),
  (9,  8,  '2026-10-18', '2026-11-01', '2026-10-30'),
  (10, 9,  '2026-07-01', '2026-07-15', '2026-11-10'),
  (1,  2,  '2026-11-01', '2026-11-15', '2026-11-19'),
  (2,  4,  '2026-11-10', '2026-11-24', NULL),
  (6,  10, '2026-11-25', '2026-12-09', NULL),
  (8,  11, '2026-11-28', '2026-12-12', NULL),
  (12, 12, '2026-12-01', '2026-12-15', NULL);

-- 6 Historical Fines
INSERT INTO fines (issue_id, overdue_days, amount, status, assessed_on, payment_date) VALUES
  (2,  6,   30.00,  'Paid',   '2026-09-25', '2026-09-26'),
  (4,  12,  60.00,  'Paid',   '2026-10-11', '2026-10-12'),
  (6,  10,  50.00,  'Unpaid', '2026-10-27', NULL),
  (8,  20,  100.00, 'Unpaid', '2026-11-15', NULL),
  (10, 118, 500.00, 'Unpaid', '2026-11-10', NULL),
  (11, 4,   20.00,  'Paid',   '2026-11-19', '2026-11-20');

-- 10 Reservations
INSERT INTO reservations (book_id, member_id, reservation_date, pickup_deadline, expiry_date, status) VALUES
  (1,  2,  '2026-10-01', '2026-10-04', '2026-10-05', 'Fulfilled'),
  (2,  4,  '2026-10-05', '2026-10-08', '2026-10-09', 'Fulfilled'),
  (5,  1,  '2026-10-15', '2026-10-18', '2026-10-19', 'Expired'),
  (10, 6,  '2026-11-01', '2026-11-04', '2026-11-05', 'Fulfilled'),
  (3,  7,  '2026-11-10', '2026-11-13', '2026-11-14', 'Cancelled'),
  (4,  8,  '2026-11-20', '2026-11-23', '2026-11-24', 'Expired'),
  (1,  10, '2026-12-01', '2026-12-04', '2026-12-05', 'Pending'),
  (2,  11, '2026-12-02', '2026-12-05', '2026-12-06', 'Pending'),
  (5,  12, '2026-12-03', '2026-12-06', '2026-12-07', 'Pending'),
  (6,  3,  '2026-12-04', '2026-12-07', '2026-12-08', 'Pending');

-- Initial Activity Feed entries
INSERT INTO activity_logs (action_type, description, entity_type, entity_id) VALUES
  ('Book issued', 'Issued “Ignited Minds” to Kavya Menon; due 2026-12-15.', 'issue', 15),
  ('Book issued', 'Issued “Wings of Fire” to Vikram Joshi; due 2026-12-12.', 'issue', 14),
  ('Book issued', 'Issued “Clean Code” to Sneha Patil; due 2026-12-09.', 'issue', 13),
  ('Book issued', 'Issued “Introduction to Algorithms” to Ananya Rao; due 2026-11-24.', 'issue', 12),
  ('Fine paid', 'Received ₹20.00 for “Database System Concepts”.', 'fine', 6);

COMMIT;
