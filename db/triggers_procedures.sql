-- Fieldnote Library Management System
-- Triggers, Stored Procedures, and Query Optimisation Examples (PostgreSQL 15+ / Supabase)

-- 1. Trigger Function: Automatically update updated_at timestamp on books & members
CREATE OR REPLACE FUNCTION fn_touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_books_updated_at ON books;
CREATE TRIGGER trg_books_updated_at
BEFORE UPDATE ON books
FOR EACH ROW
EXECUTE FUNCTION fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_members_updated_at ON members;
CREATE TRIGGER trg_members_updated_at
BEFORE UPDATE ON members
FOR EACH ROW
EXECUTE FUNCTION fn_touch_updated_at();

-- 2. Trigger Function: Automatically calculate overdue fine (₹5/day, max ₹500) on book return
CREATE OR REPLACE FUNCTION fn_calculate_fine_on_return()
RETURNS TRIGGER AS $$
DECLARE
  v_overdue_days INTEGER;
  v_fine_amount NUMERIC(8,2);
BEGIN
  IF OLD.return_date IS NULL AND NEW.return_date IS NOT NULL THEN
    v_overdue_days := GREATEST(NEW.return_date - NEW.due_date, 0);
    IF v_overdue_days > 0 THEN
      v_fine_amount := LEAST(v_overdue_days * 5.00, 500.00);
      INSERT INTO fines (user_id, issue_id, overdue_days, amount, status, assessed_on)
      VALUES (NEW.user_id, NEW.issue_id, v_overdue_days, v_fine_amount, 'Unpaid', NEW.return_date)
      ON CONFLICT (issue_id) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Stored Procedure: Atomic Book Issue with Member Status & Copy Availability Validation
CREATE OR REPLACE PROCEDURE sp_issue_book(
  p_member_id INTEGER,
  p_book_id INTEGER,
  p_issue_date DATE,
  p_duration_days INTEGER
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_member_status VARCHAR(20);
  v_total_copies INTEGER;
  v_active_loans INTEGER;
  v_due_date DATE;
BEGIN
  SELECT status INTO v_member_status FROM members WHERE member_id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member % not found', p_member_id;
  END IF;
  IF v_member_status <> 'Active' THEN
    RAISE EXCEPTION 'Cannot issue book to % member', v_member_status;
  END IF;

  SELECT total_copies INTO v_total_copies FROM books WHERE book_id = p_book_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Book % not found', p_book_id;
  END IF;

  SELECT COUNT(*) INTO v_active_loans FROM issues WHERE book_id = p_book_id AND return_date IS NULL;
  IF v_active_loans >= v_total_copies THEN
    RAISE EXCEPTION 'No copies currently available for book %', p_book_id;
  END IF;

  v_due_date := p_issue_date + p_duration_days;
  INSERT INTO issues (user_id, member_id, book_id, issue_date, due_date)
  SELECT user_id, p_member_id, p_book_id, p_issue_date, v_due_date FROM books WHERE book_id = p_book_id;
END;
$$;
