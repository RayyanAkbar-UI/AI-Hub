-- A person can hold a research or browser task for a while. See ADR-023 and ADR-024.
ALTER TABLE runs DROP CONSTRAINT runs_status_check;
ALTER TABLE runs ADD CONSTRAINT runs_status_check CHECK (
  status IN ('queued', 'running', 'waiting_approval', 'paused', 'completed', 'failed', 'cancelled')
);
ALTER TABLE runs ADD CONSTRAINT only_some_tasks_pause
  CHECK (status <> 'paused' OR task_type IN ('research', 'agent'));
-- Why the run is being stopped: the time of its pause was over, and nobody has stopped it.
ALTER TABLE runs ADD COLUMN pause_expired boolean NOT NULL DEFAULT false;
