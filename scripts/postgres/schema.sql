-- The tables of the orders example for PostgreSQL, as pg_dump and people write them.
CREATE TYPE order_status AS ENUM ('PENDING', 'DONE');
CREATE TABLE account (
  id bigint NOT NULL, tier varchar(10) NOT NULL, owner_name character varying(100), phone_number varchar(15),
  active boolean DEFAULT true NOT NULL, tags text[], details jsonb, "displayName" text,
  CONSTRAINT pk_account PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS customer_order (
  id bigint GENERATED ALWAYS AS IDENTITY, account_id bigint NOT NULL, symbol varchar(10) NOT NULL,
  status order_status DEFAULT 'PENDING' NOT NULL, quantity integer NOT NULL, fee numeric(18, 2),
  trade_date date NOT NULL, created_at timestamp(3) with time zone DEFAULT now(),
  total numeric GENERATED ALWAYS AS (quantity * 1.5) STORED,
  PRIMARY KEY (id)
);
ALTER TABLE ONLY customer_order
    ADD CONSTRAINT fk_order_account FOREIGN KEY (account_id) REFERENCES account(id);
CREATE SEQUENCE IF NOT EXISTS seq_audit;
CREATE TABLE order_audit (
  id bigint DEFAULT nextval('seq_audit') NOT NULL PRIMARY KEY, order_id bigint NOT NULL, created_by varchar(50)
);
CREATE TABLE fee_rule (tier varchar(10) PRIMARY KEY, rate numeric(9, 6) NOT NULL);

CREATE OR REPLACE FUNCTION calc_fee(p_tier varchar, p_price numeric) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
  v_rate fee_rule.rate%TYPE;
BEGIN
  -- It's the same rule as in the shop; "rate" is a part of the price.
  SELECT rate INTO v_rate FROM fee_rule WHERE tier = p_tier;
  RETURN round(p_price * v_rate, 2);
END;
$$;
CREATE OR REPLACE PROCEDURE prc_cancel_order(p_id bigint) LANGUAGE sql AS $body$
  UPDATE customer_order SET status = 'DONE' WHERE id = p_id;
$body$;
