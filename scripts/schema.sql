PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;
PRAGMA foreign_keys = ON;
PRAGMA encoding = 'UTF-8';

DROP TABLE IF EXISTS questions;
DROP TABLE IF EXISTS levels;
DROP TABLE IF EXISTS feedback_catalog;
DROP TABLE IF EXISTS db_metadata;

CREATE TABLE db_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE levels (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    pedagogical_focus TEXT NOT NULL,
    order_index INTEGER NOT NULL UNIQUE
);

CREATE TABLE questions (
    id TEXT PRIMARY KEY,                          -- Ex: "N3-Q04"
    level_id INTEGER NOT NULL REFERENCES levels(id) ON DELETE RESTRICT,
    mode TEXT NOT NULL CHECK (
        mode IN ('euclidean', 'continue_decimal', 'decimal_dividend', 'decimal_divisor')
    ),
    dividend_display TEXT NOT NULL,               -- Ex: "14,4"
    divisor_display TEXT NOT NULL,                -- Ex: "0,12"
    expected_quotient TEXT NOT NULL,              -- Ex: "120"
    expected_remainder TEXT NOT NULL,             -- Ex: "0"
    is_exact INTEGER NOT NULL CHECK (is_exact IN (0, 1)),
    expected_chave_tree_json TEXT NOT NULL CHECK (json_valid(expected_chave_tree_json)),
    reference_vector_json TEXT NOT NULL CHECK (json_valid(reference_vector_json)),
    trap_tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(trap_tags_json))
);

CREATE TABLE feedback_catalog (
    code TEXT PRIMARY KEY,
    severity TEXT NOT NULL CHECK (severity IN ('OK', 'WARN', 'ERR')),
    title TEXT NOT NULL,
    guidance_template TEXT NOT NULL
);

CREATE INDEX idx_questions_level_id ON questions(level_id, id);

