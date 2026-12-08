-- Run as a single SQL statement OUTSIDE an explicit transaction.
-- Concurrent creation keeps ingest and customer searches available.
CREATE INDEX CONCURRENTLY IF NOT EXISTS opportunities_agency_cnpj_year_idx
ON public.opportunities (agency_cnpj, year) WHERE agency_cnpj IS NOT NULL;
