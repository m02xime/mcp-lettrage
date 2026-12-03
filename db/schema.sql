-- mcp-lettrage schema. All data is synthetic (see scripts/seed.ts).
-- Idempotent: drops and recreates application objects.

-- Extensions: created by db/bootstrap.sql locally (needs superuser). On a hosted
-- Postgres where the owner may create them (Supabase, Neon...), do it here.
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE EXTENSION IF NOT EXISTS unaccent;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pg_trgm / unaccent must be created by a superuser (db/bootstrap.sql)';
END $$;

DROP SCHEMA IF EXISTS verite CASCADE;
DROP VIEW IF EXISTS v_factures_solde;
DROP TABLE IF EXISTS lettrages, releves_bancaires, avoirs, factures, clients CASCADE;

-- Customers. `alias` holds name variants that appear on bank statements
-- (payer is a parent company, trading name, truncated name...).
CREATE TABLE clients (
  id              serial PRIMARY KEY,
  code            text NOT NULL UNIQUE,          -- C0042
  raison_sociale  text NOT NULL,
  siren           char(9) NOT NULL UNIQUE,       -- fictitious
  ville           text NOT NULL,
  alias           text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE factures (
  id              serial PRIMARY KEY,
  numero          text NOT NULL UNIQUE,          -- F2026-0418
  client_id       int  NOT NULL REFERENCES clients(id),
  date_emission   date NOT NULL,
  date_echeance   date NOT NULL,
  montant_ttc     numeric(12,2) NOT NULL CHECK (montant_ttc > 0),
  escompte_taux   numeric(4,2) NOT NULL DEFAULT 0,  -- early-payment discount allowed, in %
  objet           text NOT NULL
);
CREATE INDEX factures_client_idx  ON factures(client_id);
CREATE INDEX factures_montant_idx ON factures(montant_ttc);

-- Credit notes, optionally attached to an invoice.
CREATE TABLE avoirs (
  id              serial PRIMARY KEY,
  numero          text NOT NULL UNIQUE,          -- AV2026-031
  client_id       int  NOT NULL REFERENCES clients(id),
  facture_id      int  REFERENCES factures(id),
  date_emission   date NOT NULL,
  montant         numeric(12,2) NOT NULL CHECK (montant > 0),
  motif           text NOT NULL
);

-- Incoming bank statement lines with raw, "dirty" labels.
CREATE TABLE releves_bancaires (
  id              serial PRIMARY KEY,
  date_operation  date NOT NULL,
  libelle         text NOT NULL,                 -- VIR SEPA DUPONT SARL REF F418
  montant         numeric(12,2) NOT NULL CHECK (montant > 0),
  reference_banque text NOT NULL UNIQUE
);
CREATE INDEX releves_libelle_trgm ON releves_bancaires USING gin (libelle gin_trgm_ops);
CREATE INDEX clients_nom_trgm     ON clients USING gin (raison_sociale gin_trgm_ops);

-- Already-confirmed matches (history). A statement line can settle several
-- invoices; an invoice can be settled by several lines (partial payments).
-- Exactly one of facture_id / avoir_id is set.
CREATE TABLE lettrages (
  id               serial PRIMARY KEY,
  releve_id        int REFERENCES releves_bancaires(id),
  facture_id       int REFERENCES factures(id),
  avoir_id         int REFERENCES avoirs(id),
  montant_affecte  numeric(12,2) NOT NULL,
  date_lettrage    date NOT NULL,
  CHECK ((facture_id IS NULL) <> (avoir_id IS NULL))
);
CREATE INDEX lettrages_facture_idx ON lettrages(facture_id);
CREATE INDEX lettrages_releve_idx  ON lettrages(releve_id);

-- Remaining balance per invoice: TTC - payments - credit notes already applied.
CREATE VIEW v_factures_solde AS
SELECT f.*,
       COALESCE((SELECT sum(l.montant_affecte) FROM lettrages l WHERE l.facture_id = f.id), 0) AS montant_regle,
       COALESCE((SELECT sum(a.montant) FROM avoirs a
                  JOIN lettrages l ON l.avoir_id = a.id
                 WHERE a.facture_id = f.id), 0) AS avoirs_imputes,
       f.montant_ttc
         - COALESCE((SELECT sum(l.montant_affecte) FROM lettrages l WHERE l.facture_id = f.id), 0)
         - COALESCE((SELECT sum(a.montant) FROM avoirs a
                      JOIN lettrages l ON l.avoir_id = a.id
                     WHERE a.facture_id = f.id), 0) AS reste_du
FROM factures f;

-- Ground truth for the eval cases. Lives in its own schema: the MCP tools
-- never query it (enforced by a test), so the agent cannot read the answer.
CREATE SCHEMA verite;
CREATE TABLE verite.rapprochements (
  releve_id        int PRIMARY KEY REFERENCES releves_bancaires(id),
  factures         text[] NOT NULL,   -- invoice numbers settled by this line
  avoirs           text[] NOT NULL DEFAULT '{}',
  type_ecart       text NOT NULL CHECK (type_ecart IN
                     ('aucun','paiement_partiel','double_paiement','escompte','avoir','trop_percu','inconnu')),
  montant_ecart    numeric(12,2) NOT NULL DEFAULT 0,
  categorie        text NOT NULL,     -- scenario that generated it (exact_ref, no_ref, multi_factures...)
  niveau           text NOT NULL CHECK (niveau IN ('facile','moyen','piege'))
);
