-- Run once as a Postgres superuser to create the dedicated role and database:
--   psql -U postgres -h localhost -f db/bootstrap.sql
-- psql will prompt for the new role's password (keep it in .env, never in git).
\prompt 'Password for new role lettrage: ' pw
CREATE ROLE lettrage LOGIN PASSWORD :'pw';
CREATE DATABASE lettrage OWNER lettrage ENCODING 'UTF8' TEMPLATE template0;
\connect lettrage
-- Extensions need superuser on PG18 unless trusted; create them here once.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;
