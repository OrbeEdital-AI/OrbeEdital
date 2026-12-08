-- Production prerequisite. Add only these monitored origins to the existing private staging.
SET LOCAL lock_timeout = '1200ms';
SET LOCAL statement_timeout = '6s';
ALTER TABLE orberadar_private.runs
  DROP CONSTRAINT runs_source_check,
  ADD CONSTRAINT runs_source_check CHECK (source IN
    ('amm-mt','amm-mg','licitasystem-formoso','licitasystem-cabeceira-grande','licitasystem-convales')) NOT VALID;
ALTER TABLE orberadar_private.candidates
  DROP CONSTRAINT candidates_source_check,
  ADD CONSTRAINT candidates_source_check CHECK (source IN
    ('amm-mt','amm-mg','licitasystem-formoso','licitasystem-cabeceira-grande','licitasystem-convales')) NOT VALID;
