-- Scope counters change in the same transaction as ledger and chat mutations.
CREATE TABLE IF NOT EXISTS ledger_sync_revisions (
  scope TEXT PRIMARY KEY,
  revision INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_command_lookup
  ON expenses (scope, idempotency_key, (deleted_at IS NULL) DESC)
  WHERE idempotency_key IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS expenses_sync_insert AFTER INSERT ON expenses
BEGIN
  INSERT INTO ledger_sync_revisions(scope, revision) VALUES (NEW.scope, 1)
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS expenses_sync_update AFTER UPDATE ON expenses
BEGIN
  INSERT INTO ledger_sync_revisions(scope, revision) VALUES (NEW.scope, 1)
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
  INSERT INTO ledger_sync_revisions(scope, revision)
  SELECT OLD.scope, 1 WHERE OLD.scope <> NEW.scope
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS expenses_sync_delete AFTER DELETE ON expenses
BEGIN
  INSERT INTO ledger_sync_revisions(scope, revision) VALUES (OLD.scope, 1)
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_chat_messages_sync_insert AFTER INSERT ON app_chat_messages
BEGIN
  INSERT INTO ledger_sync_revisions(scope, revision) VALUES (NEW.scope, 1)
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_chat_messages_sync_update AFTER UPDATE ON app_chat_messages
BEGIN
  INSERT INTO ledger_sync_revisions(scope, revision) VALUES (NEW.scope, 1)
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
  INSERT INTO ledger_sync_revisions(scope, revision)
  SELECT OLD.scope, 1 WHERE OLD.scope <> NEW.scope
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_chat_messages_sync_delete AFTER DELETE ON app_chat_messages
BEGIN
  INSERT INTO ledger_sync_revisions(scope, revision) VALUES (OLD.scope, 1)
  ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;
END;
