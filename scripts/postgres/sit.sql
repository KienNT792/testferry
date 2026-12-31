-- An invented shared database for scripts/postgres/check.js. Around the objects of the orders example it has everything
-- that is hard to copy: several schemas, types, functions, triggers, extensions and unusual names.
CREATE SCHEMA shop;
CREATE SCHEMA rates;
CREATE SCHEMA "Odd Name";
CREATE EXTENSION citext;
CREATE EXTENSION "uuid-ossp" SCHEMA rates;
ALTER ROLE sit SET search_path = shop, public;
SET search_path = shop, public;

CREATE TYPE order_status AS ENUM ('PENDING', 'DONE', 'it''s odd');
CREATE DOMAIN rates.percent AS numeric(9, 6) DEFAULT 0 CONSTRAINT percent_check CHECK (VALUE >= 0);
CREATE TYPE money_line AS (code varchar(10), amount numeric);
CREATE TABLE not_needed (id int);
CREATE TABLE rates.rate_list (code citext PRIMARY KEY, rate rates.percent NOT NULL);
CREATE SEQUENCE seq_audit START 5000 CACHE 50;
CREATE SEQUENCE rates.seq_region INCREMENT 10 MINVALUE 10 MAXVALUE 90 CYCLE;
SELECT nextval('seq_audit');

CREATE FUNCTION normal_name(text) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT upper(trim($1))';
CREATE FUNCTION new_code() RETURNS text LANGUAGE sql AS $$ SELECT 'N' || rates.uuid_generate_v4()::text $$;
CREATE TABLE region (
  id integer DEFAULT nextval('rates.seq_region') PRIMARY KEY, code text DEFAULT new_code() NOT NULL,
  "comment" varchar(20) DEFAULT 'it''s; new', "order" int, "Main City" int,
  CONSTRAINT uq_region UNIQUE (code), CONSTRAINT ck_region CHECK (normal_name(code) <> '' AND id > 0)
);
CREATE TABLE city (
  id serial PRIMARY KEY, region_id integer NOT NULL REFERENCES region (id) ON DELETE CASCADE,
  name text COLLATE "C", upper_name text GENERATED ALWAYS AS (upper(name)) STORED
);
ALTER TABLE region ADD CONSTRAINT fk_region_city FOREIGN KEY ("Main City") REFERENCES city (id) DEFERRABLE;
CREATE TABLE account (
  id bigint PRIMARY KEY, tier varchar(10) NOT NULL, owner_name varchar(100), phone_number varchar(15),
  city_id integer REFERENCES city (id), active boolean DEFAULT true NOT NULL, tags text[], details jsonb,
  "displayName" text, lines money_line[], key_hash bytea, since timestamp(3) with time zone, waits interval
);
CREATE UNIQUE INDEX ux_account_owner ON account (normal_name(owner_name), tier) WHERE active;
CREATE INDEX ix_account_tier ON account (tier);
CREATE TABLE customer_order (
  id bigint GENERATED ALWAYS AS IDENTITY, account_id bigint NOT NULL REFERENCES account (id), symbol varchar(10) NOT NULL,
  status order_status DEFAULT 'PENDING' NOT NULL, quantity integer NOT NULL, fee numeric(18, 2),
  trade_date date NOT NULL, created_at timestamp(3) with time zone DEFAULT now(), channel varchar(5) DEFAULT 'WEB',
  total numeric GENERATED ALWAYS AS (quantity * 1.5) STORED,
  PRIMARY KEY (id, trade_date)
) PARTITION BY RANGE (trade_date);
CREATE TABLE customer_order_p1 PARTITION OF customer_order DEFAULT;
CREATE TABLE order_audit (
  id bigint DEFAULT nextval('seq_audit') PRIMARY KEY, order_id bigint NOT NULL, created_by varchar(50)
);
CREATE VIEW rates.active_rates AS SELECT code AS tier, rate FROM rates.rate_list WHERE rate > 0;
CREATE VIEW fee_rule AS SELECT tier::varchar AS tier, rate FROM rates.active_rates;
CREATE MATERIALIZED VIEW fee_totals AS SELECT status, count(*) AS n FROM customer_order GROUP BY status;
CREATE TABLE "Odd Name"."Mixed Case" ("select" int PRIMARY KEY);
CREATE TABLE fee_work (id int PRIMARY KEY);

CREATE FUNCTION write_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO order_audit (order_id, created_by) VALUES (NEW.id, 'trigger');
  RETURN NEW;
END $$;
CREATE TRIGGER trg_order AFTER INSERT ON customer_order FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER trg_off AFTER UPDATE ON customer_order FOR EACH ROW EXECUTE FUNCTION write_audit();
ALTER TABLE customer_order DISABLE TRIGGER trg_off;

CREATE FUNCTION rate_of(a account) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT rate FROM fee_rule WHERE tier = a.tier $$;
CREATE FUNCTION rate_of(p_tier varchar) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT rate FROM fee_rule WHERE tier = p_tier $$;
CREATE FUNCTION calc_fee(p_tier varchar, p_price numeric) RETURNS numeric LANGUAGE plpgsql AS $function$
DECLARE
  v_rate numeric;
  v_odd "Odd Name"."Mixed Case"%ROWTYPE;
  v_text text := 'Phí; giá "$$" -- no comment';
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS tmp_fee (n int);
  INSERT INTO tmp_fee SELECT count(*) FROM fee_totals;
  SELECT rate_of(p_tier) INTO v_rate;
  IF v_rate IS NULL THEN
    EXECUTE 'DELETE FROM fee_work WHERE id = 1';
  END IF;
  RETURN round(p_price * extract(day FROM interval '1 day') * v_rate, 2);
END;
$function$;
CREATE PROCEDURE prc_cancel_order(p_id bigint) LANGUAGE sql BEGIN ATOMIC
  UPDATE customer_order SET status = 'DONE' WHERE id = p_id;
  DELETE FROM order_audit WHERE order_id = p_id;
END;
GRANT USAGE ON SCHEMA shop, rates TO sit;
