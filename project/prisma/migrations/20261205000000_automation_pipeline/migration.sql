-- New production line: pending -> generating_script -> script_review -> generating_media -> media_review -> published
-- (+ failed / cancelled). The old statuses are mapped: recording -> generating_media, audio_review -> media_review, ready -> published.
ALTER TABLE story_requests DROP CONSTRAINT IF EXISTS requests_status_valid;

ALTER TABLE story_requests
  ADD COLUMN kind text NOT NULL DEFAULT 'customer',
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN script_regens integer NOT NULL DEFAULT 0,
  ADD COLUMN media_regens integer NOT NULL DEFAULT 0,
  ADD COLUMN retries integer NOT NULL DEFAULT 0,
  ADD COLUMN regen_note text,
  ADD COLUMN failed_stage text,
  ADD COLUMN failure_reason text,
  ADD COLUMN audio_path text,
  ADD COLUMN cover_path text,
  ADD COLUMN audio_duration integer;

ALTER TABLE narrators ADD COLUMN voice_id text;

UPDATE story_requests SET status = CASE status
  WHEN 'recording' THEN 'generating_media'
  WHEN 'audio_review' THEN 'media_review'
  WHEN 'ready' THEN 'published'
  ELSE status END;

-- requests that already have a recording under review keep it
UPDATE story_requests r SET audio_path = s.audio_path, cover_path = s.cover_path, audio_duration = s.duration_seconds
FROM stories s WHERE s.request_id = r.id AND r.status = 'media_review';

ALTER TABLE story_requests ADD CONSTRAINT requests_status_valid CHECK (status IN
  ('draft','pending','generating_script','script_review','generating_media','media_review','published','failed','cancelled'));
ALTER TABLE story_requests ADD CONSTRAINT requests_kind_valid CHECK (kind IN ('customer','admin_for_user','sample'));
ALTER TABLE story_requests ADD CONSTRAINT requests_failed_stage_valid CHECK (failed_stage IS NULL OR failed_stage IN ('script','media'));
ALTER TABLE story_requests ADD CONSTRAINT requests_counters_valid CHECK (attempts >= 0 AND script_regens >= 0 AND media_regens >= 0 AND retries >= 0);

CREATE INDEX story_requests_status_claimed_at_idx ON story_requests (status, claimed_at);
