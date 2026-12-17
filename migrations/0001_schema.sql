-- Phones, emails, internal notes, mentor ids and log authors are deliberately
-- absent: what is never stored can never be returned.

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE students (
  student_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  grade INTEGER NOT NULL,
  coach_id TEXT NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE student_parents (
  student_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  PRIMARY KEY (student_id, parent_id)
);

CREATE TABLE roadmaps (
  student_id TEXT PRIMARY KEY,
  updated_at TEXT NOT NULL,
  goals TEXT NOT NULL -- JSON
);

CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  type TEXT NOT NULL,
  mentor_name TEXT NOT NULL,
  start TEXT NOT NULL, -- ISO 8601, always +05:30
  start_ms INTEGER NOT NULL, -- the same instant, for comparisons
  duration_min INTEGER NOT NULL,
  status TEXT NOT NULL,
  summary TEXT
);

CREATE TABLE progress_logs (
  log_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  date TEXT NOT NULL, -- YYYY-MM-DD
  text TEXT NOT NULL
);

CREATE TABLE faqs (
  faq_id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  audience TEXT NOT NULL
);

CREATE TABLE actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  tool TEXT NOT NULL,
  caller_id TEXT NOT NULL,
  role TEXT NOT NULL,
  student_id TEXT NOT NULL,
  args TEXT NOT NULL, -- JSON
  result TEXT NOT NULL -- JSON
);
