-- Cloudflare D1 schema for Kei Tsz Math Analyzer shared cloud assessments

CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY,
  grade TEXT NOT NULL,
  title TEXT NOT NULL,
  pages_per_student INTEGER NOT NULL DEFAULT 4,
  marking_mode TEXT NOT NULL DEFAULT 'teacher_marked',
  answer_key_name TEXT,
  answer_key_json TEXT NOT NULL,
  excluded_refs_json TEXT NOT NULL DEFAULT '[]',
  grade_insights_json TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS class_batches (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL,
  class_name TEXT NOT NULL,
  expected_questions_json TEXT NOT NULL,
  student_results_json TEXT NOT NULL,
  insights_json TEXT,
  student_count INTEGER NOT NULL DEFAULT 0,
  average_score REAL NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(assessment_id, class_name),
  FOREIGN KEY (assessment_id) REFERENCES assessments(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_assessments_updated ON assessments(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_class_batches_assessment ON class_batches(assessment_id);
