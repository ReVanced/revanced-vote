CREATE TABLE sessions_migration (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    topic TEXT NOT NULL,
    description TEXT NOT NULL,
    stake DECIMAL(10, 2) NOT NULL,
    round_start_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    round_duration INTEGER DEFAULT 1440,
);

INSERT INTO sessions_migration (id, key, topic, description, stake)
SELECT id, key, topic, description, stake
FROM sessions;

PRAGMA foreign_keys = OFF;

DROP TABLE sessions;

PRAGMA foreign_keys = ON;

ALTER TABLE sessions_migration RENAME TO sessions;

DROP INDEX IF EXISTS idx_votes_recipient_id;

CREATE INDEX IF NOT EXISTS idx_votes_voter_recipient
ON votes(voter_id, recipient_id);
