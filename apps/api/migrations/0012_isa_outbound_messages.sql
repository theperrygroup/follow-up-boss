-- Outbound email + SMS rows ingested from FUB webhooks (emailsCreated, textMessagesCreated).
-- Calls remain in `calls`; this table is only for non-call channels.

CREATE TABLE IF NOT EXISTS isa_outbound_messages (
  channel           TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  fub_resource_id   INTEGER NOT NULL,
  isa_user_id       INTEGER NOT NULL,
  occurred_at       TEXT NOT NULL,
  raw_json          TEXT NOT NULL,
  PRIMARY KEY (channel, fub_resource_id)
);

CREATE INDEX IF NOT EXISTS idx_isa_outbound_messages_isa_time
  ON isa_outbound_messages (isa_user_id, occurred_at);

INSERT INTO settings (key, value_json) VALUES
  ('communicationTargets', json_object(
    'dailyCalls', 25,
    'dailyEmails', 15,
    'dailySms', 20
  ))
ON CONFLICT(key) DO NOTHING;
