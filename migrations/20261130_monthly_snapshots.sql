CREATE TABLE IF NOT EXISTS ledger_month_revisions (
  scope TEXT NOT NULL,
  month TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY (scope, month)
);
CREATE TABLE IF NOT EXISTS ledger_month_snapshots (
  scope TEXT NOT NULL,
  month TEXT NOT NULL,
  member TEXT NOT NULL,
  kind TEXT NOT NULL,
  revision_token TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (scope, month, member, kind)
);

CREATE TRIGGER IF NOT EXISTS expense_month_insert AFTER INSERT ON expenses
BEGIN
  INSERT INTO ledger_month_revisions(scope, month, revision)
  VALUES (NEW.scope, substr(NEW.date, 1, 7), 1)
  ON CONFLICT(scope,month) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS expense_month_delete AFTER DELETE ON expenses
BEGIN
  INSERT INTO ledger_month_revisions(scope, month, revision)
  VALUES (OLD.scope, substr(OLD.date, 1, 7), 1)
  ON CONFLICT(scope,month) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER IF NOT EXISTS expense_month_update AFTER UPDATE ON expenses
BEGIN
  INSERT INTO ledger_month_revisions(scope, month, revision)
  VALUES (NEW.scope, substr(NEW.date, 1, 7), 1)
  ON CONFLICT(scope,month) DO UPDATE SET revision = revision + 1;
  INSERT INTO ledger_month_revisions(scope, month, revision)
  SELECT OLD.scope, substr(OLD.date, 1, 7), 1
  WHERE OLD.scope <> NEW.scope OR substr(OLD.date, 1, 7) <> substr(NEW.date, 1, 7)
  ON CONFLICT(scope,month) DO UPDATE SET revision = revision + 1;
END;
