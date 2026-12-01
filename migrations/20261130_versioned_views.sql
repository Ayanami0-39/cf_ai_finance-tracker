CREATE TABLE IF NOT EXISTS ledger_component_revisions (
  scope TEXT NOT NULL,
  component TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY (scope, component)
);
CREATE TABLE IF NOT EXISTS ledger_backup_checkpoints (
  scope TEXT NOT NULL,
  component TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY (scope, component)
);

CREATE TRIGGER IF NOT EXISTS expenses_component_insert AFTER INSERT ON expenses
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (NEW.scope, 'expenses', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS expenses_component_update AFTER UPDATE ON expenses
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (NEW.scope, 'expenses', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
  INSERT INTO ledger_component_revisions(scope, component, revision)
  SELECT OLD.scope, 'expenses', 1 WHERE OLD.scope <> NEW.scope
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS expenses_component_delete AFTER DELETE ON expenses
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (OLD.scope, 'expenses', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_chat_messages_component_insert AFTER INSERT ON app_chat_messages
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (NEW.scope, 'chat', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_chat_messages_component_update AFTER UPDATE ON app_chat_messages
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (NEW.scope, 'chat', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
  INSERT INTO ledger_component_revisions(scope, component, revision)
  SELECT OLD.scope, 'chat', 1 WHERE OLD.scope <> NEW.scope
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_chat_messages_component_delete AFTER DELETE ON app_chat_messages
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (OLD.scope, 'chat', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_scope_metadata_component_insert AFTER INSERT ON app_scope_metadata
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (NEW.scope, 'metadata', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_scope_metadata_component_update AFTER UPDATE ON app_scope_metadata
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (NEW.scope, 'metadata', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
  INSERT INTO ledger_component_revisions(scope, component, revision)
  SELECT OLD.scope, 'metadata', 1 WHERE OLD.scope <> NEW.scope
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS app_scope_metadata_component_delete AFTER DELETE ON app_scope_metadata
BEGIN
  INSERT INTO ledger_component_revisions(scope, component, revision) VALUES (OLD.scope, 'metadata', 1)
  ON CONFLICT(scope,component) DO UPDATE SET revision = revision + 1;
END;
