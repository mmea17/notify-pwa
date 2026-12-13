ALTER TABLE user_settings ADD COLUMN summary_mode TEXT DEFAULT 'fixed';
ALTER TABLE user_settings ADD COLUMN summary_minutes INTEGER DEFAULT 1320;
ALTER TABLE user_settings ADD COLUMN summary_enabled INTEGER DEFAULT 1;
ALTER TABLE prayers_log ADD COLUMN eligible INTEGER NOT NULL DEFAULT 1;
ALTER TABLE routines_log ADD COLUMN eligible INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS routine_changes (
  id INTEGER PRIMARY KEY,
  routine_id TEXT NOT NULL REFERENCES time_windows(id) ON DELETE CASCADE,
  active INTEGER NOT NULL,
  changed_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS changes_by_routine ON routine_changes(routine_id, id);
CREATE TRIGGER IF NOT EXISTS routine_activation AFTER UPDATE OF is_active ON time_windows
WHEN OLD.is_active != NEW.is_active
BEGIN
  INSERT INTO routine_changes(routine_id, active) VALUES(NEW.id, NEW.is_active);
  UPDATE time_windows SET last_sent_at=NULL WHERE id=NEW.id;
END;

CREATE TABLE IF NOT EXISTS reminder_delivery (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  item TEXT NOT NULL,
  slot TEXT NOT NULL,
  PRIMARY KEY(user_id, day, item, slot)
);

-- Only untouched starter focus windows without a completion history.
UPDATE time_windows SET routine_type='continuous', timing_type='fixed_time'
WHERE routine_type='athkar' AND mode='random' AND start_prayer IS NULL
  AND ((id LIKE 'win-morn-%' AND name='فترة العمل الصباحية' AND icon='Briefcase' AND start_time='09:00' AND end_time='14:00')
    OR (id LIKE 'win-eve-%' AND name='فترة المساء والراحة' AND icon='Moon' AND start_time='18:00' AND end_time='22:00'))
  AND NOT EXISTS (SELECT 1 FROM routines_log WHERE routine_id=time_windows.id AND status='completed');
