CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  languages TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'submitted', 'graded')),
  content_json TEXT NOT NULL,
  overall_comment TEXT,
  submitted_at TEXT,
  graded_at TEXT
);
CREATE INDEX lessons_by_status ON lessons (status, created_at);

CREATE TABLE answers (
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (lesson_id, item_id)
);

-- language and topic are copied from the lesson so topic_stats can be rebuilt with plain SQL.
CREATE TABLE feedback (
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  language TEXT NOT NULL,
  topic TEXT NOT NULL,
  correct TEXT NOT NULL CHECK (correct IN ('yes', 'partial', 'no')),
  correction TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  score REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
  PRIMARY KEY (lesson_id, item_id)
);
CREATE INDEX feedback_by_topic ON feedback (language, topic);

CREATE TABLE topic_stats (
  language TEXT NOT NULL,
  topic TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  avg_score REAL NOT NULL,
  last_score REAL NOT NULL,
  last_seen TEXT NOT NULL,
  PRIMARY KEY (language, topic)
);

CREATE TABLE card_reviews (
  card_key TEXT PRIMARY KEY,
  box INTEGER NOT NULL,
  due_at TEXT NOT NULL
);

CREATE TABLE login_failures (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX login_failures_by_ip ON login_failures (ip, at);
