ALTER TABLE processing_jobs
    ADD COLUMN worker_token uuid,
    ADD COLUMN lease_expires_at timestamptz;

CREATE TABLE processing_job_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job_id uuid NOT NULL REFERENCES processing_jobs(id),
    status text NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    data jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX processing_job_events_job_id_idx ON processing_job_events(job_id, id);
CREATE INDEX processing_jobs_lease_idx ON processing_jobs(lease_expires_at) WHERE status = 'running';

INSERT INTO processing_job_events(job_id, status, data)
SELECT id, status, jsonb_build_object('result', result, 'error', error_message)
FROM processing_jobs;
