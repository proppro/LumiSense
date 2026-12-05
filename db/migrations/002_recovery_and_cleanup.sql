ALTER TABLE generation_attempts ADD COLUMN recovered_from_attempt_id uuid REFERENCES generation_attempts(id);
ALTER TABLE generation_attempts ADD COLUMN generation_requested boolean NOT NULL DEFAULT true;
ALTER TABLE assets ADD COLUMN cleanup_lease_owner text;
ALTER TABLE assets ADD COLUMN cleanup_lease_until timestamptz;
