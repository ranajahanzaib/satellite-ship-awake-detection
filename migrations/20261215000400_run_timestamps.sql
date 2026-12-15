ALTER TABLE experiment_runs DROP CONSTRAINT experiment_runs_check;

ALTER TABLE experiment_runs ADD CONSTRAINT experiment_runs_time_order CHECK (
    (finished_at IS NULL OR started_at IS NOT NULL OR status = 'cancelled')
    AND (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at)
);
