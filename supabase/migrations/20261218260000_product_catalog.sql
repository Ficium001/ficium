-- Product catalogue (KJ, 18 Dec 2026): every product a borrower can ask for,
-- its limits and questions, and the "Not sure what fits?" quiz, set in the admin
-- site (Setup > Products) instead of in the app's code.
--
--   admin.product_catalog   the whole catalogue, one versioned document, written
--                           only by admin-sync (topic catalog.published)
--   admin.product_limits    the limits of each product, kept from the document,
--                           so the database itself can check a new request
--   public.product_catalog()  what the app reads (nothing secret)
--   requests: a new request must be for a product on offer, with an amount and
--             term inside its limits. Until now only the app checked this.
--
-- The seed is the setup the app had in code (src/individual/requests/catalog/defaults.ts).
-- Product types with no catalogue entry (mixed_portfolio baskets) are not checked.

BEGIN;

CREATE TABLE admin.product_catalog (
  id         text PRIMARY KEY CHECK (id = 'global'),
  doc        jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND (doc->>'version') = '1'
                                   AND jsonb_typeof(doc->'products') = 'array' AND jsonb_typeof(doc->'quiz') = 'object'),
  version    bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE admin.product_catalog IS 'The product catalogue the app shows. Written only by admin-sync (catalog.published).';

CREATE TABLE admin.product_limits (
  code         text PRIMARY KEY,
  product_type public.product_type NOT NULL,
  active       boolean NOT NULL,
  min_amount   numeric NOT NULL CHECK (min_amount >= 0),
  max_amount   numeric NOT NULL CHECK (max_amount >= min_amount),
  min_term     integer NOT NULL CHECK (min_term >= 1),
  max_term     integer NOT NULL CHECK (max_term >= min_term)
);
COMMENT ON TABLE admin.product_limits IS 'Limits per catalogue product, rebuilt from admin.product_catalog; checked on every new request.';

ALTER TABLE admin.product_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.product_limits  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.product_catalog, admin.product_limits FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON admin.product_catalog TO ci_readonly;   -- as live grants every new table
GRANT SELECT ON admin.product_limits TO ci_readonly;

-- ── Keep the limits in step with the document ──
CREATE FUNCTION admin._catalog_limits_rebuild() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM admin.product_limits;
  INSERT INTO admin.product_limits (code, product_type, active, min_amount, max_amount, min_term, max_term)
  SELECT p->>'code', (p->>'productType')::public.product_type, (p->>'active')::boolean,
         (p->>'minAmount')::numeric, (p->>'maxAmount')::numeric, (p->>'minTerm')::integer, (p->>'maxTerm')::integer
    FROM admin.product_catalog c, jsonb_array_elements(c.doc->'products') p
   WHERE c.id = 'global';
END $$;
REVOKE ALL ON FUNCTION admin._catalog_limits_rebuild() FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO admin.product_catalog (id, doc, version) VALUES ('global', '{"version":1,"products":[{"code":"personal_loan","productType":"personal_loan","active":true,"label":"Personal Loan","hint":"For personal expenses, travel, education or debt consolidation","icon":"HandCoins","color":"ficium","minAmount":50000,"maxAmount":2000000,"defaultAmount":300000,"minTerm":12,"maxTerm":84,"defaultTerm":36,"typicalMaxFinancedPct":80,"aliases":["personal","education","renovation"],"questions":[{"key":"__amount","question":"How much do you need?","subtext":"Loan amount in MUR","type":"amount"},{"key":"__term","question":"Over how many months?","subtext":"Repayment period","type":"term"},{"key":"purpose","question":"What do you need it for?","subtext":"Providers see this — not your name","type":"text","placeholder":"e.g. Debt consolidation, home renovation","required":true},{"key":"urgency","question":"How soon do you need it?","type":"select","options":["Within 1 week","Within 1 month","1–3 months","No rush"],"required":false}]},{"code":"sme_loan","productType":"sme_loan","active":true,"label":"SME Loan","hint":"Working capital, equipment or growth funding for your business","icon":"Building2","color":"violet","minAmount":200000,"maxAmount":10000000,"defaultAmount":1000000,"minTerm":12,"maxTerm":120,"defaultTerm":60,"typicalMaxFinancedPct":80,"aliases":[],"questions":[{"key":"__what","question":"What is the loan for?","type":"choices","groups":[{"key":"loan_purpose","label":"The money is for","options":["Working capital","Equipment","Expansion","Property acquisition","Other"]},{"key":"business_type","label":"Your business","options":["Sole trader","SME","Company / Ltd","Partnership"]}]},{"key":"years_operating","question":"How long have you been operating?","type":"select","options":["Less than 1 year","1–2 years","3–5 years","5+ years"],"required":true},{"key":"annual_turnover","question":"Annual turnover? (MUR)","subtext":"Most recent financial year","type":"number","placeholder":"e.g. 5000000","required":true},{"key":"__amount","question":"What does it cost, and how much do you want to finance?","subtext":"Change any figure; the others adjust so they always add up","type":"financing","costKey":"asset_value","financeWhen":{"key":"loan_purpose","values":["Equipment","Property acquisition"]},"costLabel":"Equipment price","costLabels":{"key":"loan_purpose","labels":{"Property acquisition":"Property price"}},"fallbackQuestion":"How much does your business need?"},{"key":"__term","question":"Over how many months?","type":"term"}]},{"code":"mortgage","productType":"mortgage","active":true,"label":"Home Loan","hint":"Finance your property purchase or construction","icon":"Home","color":"amber","minAmount":500000,"maxAmount":20000000,"defaultAmount":3000000,"minTerm":60,"maxTerm":360,"defaultTerm":240,"typicalMaxFinancedPct":80,"aliases":[],"questions":[{"key":"__what","question":"What do you want to do?","type":"choices","groups":[{"key":"purpose","label":"This loan is for","options":["Purchase","Construction","Refinance"]},{"key":"property_type","label":"Type of property","options":["Apartment","House","Land + build","Commercial"]}]},{"key":"property_location","question":"Where is the property?","subtext":"Town or region","type":"text","placeholder":"e.g. Flic en Flac, Grand Baie","required":true},{"key":"__amount","question":"What does it cost, and how much do you want to finance?","subtext":"Change any figure; the others adjust so they always add up","type":"financing","costKey":"property_value","costLabel":"Property price","costLabels":{"key":"purpose","labels":{"Refinance":"Current property value","Construction":"Total cost (land and build)"}}},{"key":"__term","question":"Over how many years?","subtext":"Typical home loans run 15–25 years","type":"term"}]},{"code":"fixed_deposit","productType":"fixed_deposit","active":true,"label":"Place a Deposit","hint":"Lock in your savings and let providers compete for your deposit","icon":"PiggyBank","color":"emerald","minAmount":50000,"maxAmount":10000000,"defaultAmount":500000,"minTerm":3,"maxTerm":60,"defaultTerm":12,"typicalMaxFinancedPct":80,"aliases":["deposit"],"questions":[{"key":"__amount","question":"How much do you want to deposit?","subtext":"Amount in MUR","type":"amount"},{"key":"term_preference","question":"For how long?","type":"select","options":["3 months","6 months","12 months","24 months","Flexible"],"required":true},{"key":"currency","question":"In which currency?","type":"select","options":["MUR","USD","EUR","GBP"],"required":true},{"key":"withdrawal","question":"Do you need early access?","type":"select","options":["No — fixed term","Notice period acceptable","Yes — instant access needed"],"required":true}]},{"code":"investment_account","productType":"investment_account","active":true,"label":"Grow My Savings","hint":"Providers pitch their best savings and investment products","icon":"LineChart","color":"sky","minAmount":100000,"maxAmount":10000000,"defaultAmount":500000,"minTerm":12,"maxTerm":60,"defaultTerm":24,"typicalMaxFinancedPct":80,"aliases":["savings"],"questions":[{"key":"__amount","question":"How much do you have to invest?","subtext":"Initial amount in MUR","type":"amount"},{"key":"monthly_contribution","question":"Monthly top-up? (MUR)","subtext":"Optional — enter 0 if lump sum only","type":"number","placeholder":"0","required":false},{"key":"investment_horizon","question":"How long is your investment horizon?","type":"select","options":["Less than 1 year","1–3 years","3–5 years","5–10 years","10+ years"],"required":true},{"key":"risk_appetite","question":"What is your risk appetite?","type":"select","options":["Low — preserve capital","Medium — balanced growth","High — maximise returns"],"required":true},{"key":"liquidity","question":"Can you lock the funds away?","type":"select","options":["Yes — fully locked","Partial access needed","Need full flexibility"],"required":true}]},{"code":"business_loan","productType":"business_loan","active":true,"label":"Business Loan","hint":"Corporate credit, expansion or acquisition financing","icon":"Briefcase","color":"indigo","minAmount":500000,"maxAmount":50000000,"defaultAmount":2000000,"minTerm":12,"maxTerm":120,"defaultTerm":60,"typicalMaxFinancedPct":80,"aliases":["business"],"questions":[{"key":"__what","question":"What is the loan for?","type":"choices","groups":[{"key":"loan_purpose","label":"The money is for","options":["Working capital","Equipment","Expansion","Property acquisition","Other"]},{"key":"business_type","label":"Your business","options":["Sole trader","SME","Company / Ltd","Partnership"]}]},{"key":"years_operating","question":"How long have you been operating?","type":"select","options":["Less than 1 year","1–2 years","3–5 years","5+ years"],"required":true},{"key":"annual_turnover","question":"Annual turnover? (MUR)","subtext":"Most recent financial year","type":"number","placeholder":"e.g. 5000000","required":true},{"key":"__amount","question":"What does it cost, and how much do you want to finance?","subtext":"Change any figure; the others adjust so they always add up","type":"financing","costKey":"asset_value","financeWhen":{"key":"loan_purpose","values":["Equipment","Property acquisition"]},"costLabel":"Equipment price","costLabels":{"key":"loan_purpose","labels":{"Property acquisition":"Property price"}},"fallbackQuestion":"How much does your business need?"},{"key":"__term","question":"Over how many months?","type":"term"}]},{"code":"credit_card","productType":"credit_card","active":true,"label":"Credit Card","hint":"Compare card offers — cashback, rewards, travel benefits","icon":"CreditCard","color":"pink","minAmount":10000,"maxAmount":500000,"defaultAmount":50000,"minTerm":12,"maxTerm":36,"defaultTerm":12,"typicalMaxFinancedPct":80,"aliases":["credit"],"questions":[{"key":"credit_limit","question":"What credit limit do you want? (MUR)","subtext":"Desired monthly limit","type":"number","placeholder":"e.g. 50000","required":true},{"key":"primary_use","question":"What will you use it for mainly?","type":"select","options":["Everyday spend","Travel","Business expenses","Online shopping"],"required":true},{"key":"existing_cards","question":"Do you have existing credit cards?","type":"select","options":["No cards","1 card","2 cards","3 or more"],"required":false}]},{"code":"leasing","productType":"leasing","active":true,"label":"Vehicle Loan","hint":"Car or commercial vehicle — providers compete on rates","icon":"Car","color":"orange","minAmount":100000,"maxAmount":5000000,"defaultAmount":500000,"minTerm":12,"maxTerm":60,"defaultTerm":36,"typicalMaxFinancedPct":80,"aliases":["vehicle"],"questions":[{"key":"__what","question":"What do you want to finance?","type":"choices","groups":[{"key":"vehicle_type","label":"Type of vehicle","options":["Car","Motorcycle","Van / pickup","Commercial vehicle"]},{"key":"vehicle_condition","label":"New or used","options":["New","Used"]}]},{"key":"__amount","question":"What does it cost, and how much do you want to finance?","subtext":"Change any figure; the others adjust so they always add up","type":"financing","costKey":"vehicle_value","costLabel":"Vehicle price"},{"key":"__term","question":"Over how many months?","type":"term"}]},{"code":"overdraft","productType":"overdraft","active":true,"label":"Overdraft","hint":"Flexible revolving credit for short-term needs","icon":"Banknote","color":"red","minAmount":20000,"maxAmount":2000000,"defaultAmount":100000,"minTerm":6,"maxTerm":24,"defaultTerm":12,"typicalMaxFinancedPct":80,"aliases":[],"questions":[{"key":"__amount","question":"How much overdraft do you need?","subtext":"Credit limit in MUR","type":"amount"},{"key":"__term","question":"For how long?","type":"term"},{"key":"purpose","question":"What is it for?","type":"select","options":["Day-to-day cash flow","Business expenses","Emergency buffer","Other"],"required":true}]},{"code":"equities","productType":"equities","active":true,"label":"Listed Shares","hint":"Invest in SEM-listed companies — institutions compete on fees and access","icon":"TrendingUp","color":"teal","minAmount":25000,"maxAmount":10000000,"defaultAmount":100000,"minTerm":6,"maxTerm":120,"defaultTerm":12,"typicalMaxFinancedPct":80,"aliases":["shares"],"questions":[{"key":"__amount","question":"How much do you want to invest in shares?","subtext":"Initial amount in MUR","type":"amount"},{"key":"market_focus","question":"Which markets interest you?","type":"select","options":["SEM (Mauritius)","Pan-Africa","Global","Mixed"],"required":true},{"key":"investment_style","question":"What''s your investment style?","type":"select","options":["Buy and hold long-term","Active trading","Dividend income","Growth"],"required":true},{"key":"risk_appetite","question":"What is your risk appetite?","type":"select","options":["Low — blue-chip only","Medium — balanced portfolio","High — growth stocks"],"required":true},{"key":"investment_horizon","question":"What is your investment horizon?","type":"select","options":["Under 1 year","1–3 years","3–5 years","5–10 years","10+ years"],"required":true},{"key":"sector_preference","question":"Any sector preference?","subtext":"Optional","type":"text","placeholder":"e.g. Banking, tourism, technology","required":false}]},{"code":"unit_trust","productType":"unit_trust","active":true,"label":"Unit Trusts","hint":"FSC-regulated collective investment schemes — diversified portfolios","icon":"Layers","color":"cyan","minAmount":10000,"maxAmount":10000000,"defaultAmount":100000,"minTerm":12,"maxTerm":120,"defaultTerm":36,"typicalMaxFinancedPct":80,"aliases":["funds"],"questions":[{"key":"__amount","question":"How much do you want to invest?","subtext":"Initial lump sum in MUR","type":"amount"},{"key":"monthly_contribution","question":"Monthly top-up? (MUR)","subtext":"Optional — enter 0 for lump sum only","type":"number","placeholder":"0","required":false},{"key":"fund_type","question":"What type of fund?","type":"select","options":["Equity fund","Bond fund","Balanced fund","Money market","No preference"],"required":true},{"key":"risk_appetite","question":"What is your risk appetite?","type":"select","options":["Low — capital preservation","Medium — balanced growth","High — maximum returns"],"required":true},{"key":"investment_horizon","question":"How long can you stay invested?","type":"select","options":["1–2 years","3–5 years","5–10 years","10+ years"],"required":true},{"key":"distribution","question":"How do you want returns paid?","type":"select","options":["Reinvested (accumulation)","Paid out regularly (income)"],"required":true}]},{"code":"savings_plan","productType":"savings_plan","active":true,"label":"Monthly Plan","hint":"Systematic monthly investment — set a target and let providers compete","icon":"CalendarDays","color":"green","minAmount":2000,"maxAmount":200000,"defaultAmount":5000,"minTerm":12,"maxTerm":120,"defaultTerm":36,"typicalMaxFinancedPct":80,"aliases":["monthly"],"questions":[{"key":"__amount","question":"How much can you save each month?","subtext":"Monthly contribution in MUR","type":"amount"},{"key":"target_amount","question":"What is your savings target? (MUR)","subtext":"Your goal amount","type":"number","placeholder":"e.g. 1000000","required":true},{"key":"target_years","question":"When do you want to reach your target?","type":"select","options":["1–2 years","3–5 years","5–10 years","10–15 years","15+ years"],"required":true},{"key":"objective","question":"What are you saving for?","type":"select","options":["Retirement","Children''s education","Buy property","Emergency fund","Wealth building","Other"],"required":true},{"key":"flexibility","question":"Do you need to be able to pause or withdraw?","type":"select","options":["Yes — need flexibility","No — I can commit monthly","Partial flexibility"],"required":true}]},{"code":"government_bonds","productType":"government_bonds","active":true,"label":"Gov Bonds","hint":"Treasury bills and government securities — capital-protected returns","icon":"Landmark","color":"lime","minAmount":50000,"maxAmount":20000000,"defaultAmount":250000,"minTerm":3,"maxTerm":120,"defaultTerm":24,"typicalMaxFinancedPct":80,"aliases":["bonds"],"questions":[{"key":"__amount","question":"How much do you want to invest in bonds?","subtext":"Amount in MUR","type":"amount"},{"key":"maturity","question":"What maturity do you prefer?","type":"select","options":["Short-term (under 2 years)","Medium-term (2–7 years)","Long-term (7+ years)","No preference"],"required":true},{"key":"income_preference","question":"How do you want income paid?","type":"select","options":["Regular coupon payments","Zero-coupon (lump sum at maturity)","No preference"],"required":true},{"key":"currency","question":"In which currency?","type":"select","options":["MUR","USD","EUR","GBP","Mixed"],"required":true},{"key":"rollover","question":"At maturity, would you reinvest?","type":"select","options":["Yes — auto-reinvest","No — return funds","Undecided"],"required":false}]},{"code":"offshore_investment","productType":"offshore_investment","active":true,"label":"Offshore","hint":"International exposure through Mauritius''s global financial centre","icon":"Globe","color":"sky","minAmount":50000,"maxAmount":50000000,"defaultAmount":500000,"minTerm":12,"maxTerm":120,"defaultTerm":36,"typicalMaxFinancedPct":80,"aliases":["offshore"],"questions":[{"key":"__amount","question":"How much do you want to invest offshore?","subtext":"Amount in MUR equivalent","type":"amount"},{"key":"currency","question":"Preferred currency?","type":"select","options":["USD","EUR","GBP","Mixed / No preference"],"required":true},{"key":"geography","question":"Which regions interest you?","type":"select","options":["Africa","Europe","USA / North America","Asia-Pacific","Emerging markets","Global diversified"],"required":true},{"key":"asset_class","question":"What asset class?","type":"select","options":["Equities","Bonds","Multi-asset fund","Real estate","Private equity","No preference"],"required":true},{"key":"risk_appetite","question":"What is your risk appetite?","type":"select","options":["Low — capital preservation","Medium — balanced","High — growth"],"required":true},{"key":"investment_horizon","question":"What is your investment horizon?","type":"select","options":["1–3 years","3–5 years","5–10 years","10+ years"],"required":true}]}],"quiz":{"enabled":true,"questions":[{"key":"horizon","question":"How long can you leave this money invested?","subtext":"Your investment horizon","options":[{"label":"Under 1 year","score":1},{"label":"1–5 years","score":2},{"label":"5+ years","score":3}]},{"key":"risk_tolerance","question":"If your investment dropped 15% in a year, what would you do?","subtext":"There''s no wrong answer — this just shapes what we show you","options":[{"label":"Move it somewhere safer","score":1},{"label":"Wait it out","score":2},{"label":"See it as a buying opportunity","score":3}]},{"key":"liquidity","question":"Do you need to be able to access these funds quickly?","subtext":"Liquidity need","options":[{"label":"Yes — I may need it any time","score":1},{"label":"Occasionally, with some notice","score":2},{"label":"No — this is money I can lock away","score":3}]}],"buckets":[{"key":"preservation","label":"Capital Preservation","blurb":"You''d rather protect what you have than chase higher returns.","upToScore":4,"products":["fixed_deposit","government_bonds"]},{"key":"balanced","label":"Balanced","blurb":"You''re comfortable with some ups and downs for better long-term growth.","upToScore":6,"products":["unit_trust","investment_account"]},{"key":"growth","label":"Growth","blurb":"You''re investing for the long run and can ride out volatility.","upToScore":null,"products":["equities","offshore_investment"]}]}}'::jsonb, 0);
SELECT admin._catalog_limits_rebuild();

-- ── Sync from the admin site ──
-- The admin database has checked the document in full (shape, limits, questions);
-- this re-checks what the database relies on and refuses anything else.
CREATE FUNCTION admin._sync_catalog(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d jsonb := p->'doc';
BEGIN
  IF d IS NULL OR jsonb_typeof(d) <> 'object' OR (d->>'version') IS DISTINCT FROM '1'
     OR jsonb_typeof(d->'products') <> 'array' OR jsonb_typeof(d->'quiz') <> 'object'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'products') x WHERE (x->>'active')::boolean) THEN
    RAISE EXCEPTION 'invalid product catalogue' USING ERRCODE = '22023';
  END IF;
  UPDATE admin.product_catalog SET doc = d, version = (p->>'version')::bigint, updated_at = now() WHERE id = 'global';
  PERFORM admin._catalog_limits_rebuild();   -- a bad type or limit fails here and rolls back
END $$;
REVOKE ALL ON FUNCTION admin._sync_catalog(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ── What the app reads ──
CREATE FUNCTION public.product_catalog() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT doc FROM admin.product_catalog WHERE id = 'global'
$$;
REVOKE ALL ON FUNCTION public.product_catalog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog() TO anon, authenticated, service_role;

-- ── Every new request is checked against the catalogue ──
CREATE FUNCTION admin.check_request_catalog() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE lo numeric; hi numeric; tlo integer; thi integer; n integer;
BEGIN
  SELECT count(*) INTO n FROM admin.product_limits WHERE product_type = NEW.product_type;
  IF n = 0 THEN RETURN NEW; END IF;   -- not a catalogue product (e.g. a basket)
  SELECT min(min_amount), max(max_amount), min(min_term), max(max_term) INTO lo, hi, tlo, thi
    FROM admin.product_limits WHERE product_type = NEW.product_type AND active;
  IF lo IS NULL THEN
    RAISE EXCEPTION 'This product is not offered right now.' USING ERRCODE = '22023';
  END IF;
  IF NEW.amount IS NULL OR NEW.amount < lo OR NEW.amount > hi THEN
    RAISE EXCEPTION 'The amount must be between MUR % and MUR %.',
      to_char(lo, 'FM999,999,999,990'), to_char(hi, 'FM999,999,999,990') USING ERRCODE = '22023';
  END IF;
  IF NEW.preferred_term_months IS NOT NULL AND (NEW.preferred_term_months < tlo OR NEW.preferred_term_months > thi) THEN
    RAISE EXCEPTION 'The term must be between % and % months.', tlo, thi USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admin.check_request_catalog() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_request_catalog BEFORE INSERT ON public.requests
  FOR EACH ROW EXECUTE FUNCTION admin.check_request_catalog();

-- ── Route the new topic ──
CREATE OR REPLACE FUNCTION admin.sync_apply(p_event_id uuid, p_topic text, p_aggregate_type text, p_aggregate_id text, p_version bigint, p_payload jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE cur bigint; outcome text;
BEGIN
  IF p_event_id IS NULL OR p_version IS NULL OR p_version < 1 OR p_payload IS NULL THEN
    RAISE EXCEPTION 'invalid sync event' USING ERRCODE = '22023';
  END IF;
  -- topic, aggregate and payload must agree: no cross-wiring
  IF NOT (
       (p_topic IN ('offer.listing_upserted','offer.listing_removed') AND p_aggregate_type = 'offer'
          AND p_aggregate_id = p_payload->>'id')
    OR (p_topic = 'kyc.policy_changed' AND p_aggregate_type = 'kyc_policy' AND p_aggregate_id = 'global'
          AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'config.setting_changed' AND p_aggregate_type = 'setting' AND p_aggregate_id = p_payload->>'key'
          AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'kyc.case_decided' AND p_aggregate_type = 'kyc_submission'
          AND p_aggregate_id = p_payload->>'submission_id' AND p_version = 1)
    OR (p_topic = 'client.access_changed' AND p_aggregate_type = 'client'
          AND p_aggregate_id = p_payload->>'client_id' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'app.release_policy_changed' AND p_aggregate_type = 'app_release'
          AND p_aggregate_id = p_payload->>'platform' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'api.channel_policy_changed' AND p_aggregate_type = 'api_channel'
          AND p_aggregate_id = p_payload->>'channel' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'catalog.published' AND p_aggregate_type = 'catalog' AND p_aggregate_id = 'global'
          AND (p_payload->>'version')::bigint = p_version)) THEN
    RAISE EXCEPTION 'unknown topic or inconsistent event %', p_topic USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM admin.sync_log WHERE event_id = p_event_id) THEN RETURN 'duplicate'; END IF;

  INSERT INTO admin.sync_state (aggregate_type, aggregate_id, applied_version, last_event_id)
  VALUES (p_aggregate_type, p_aggregate_id, 0, p_event_id) ON CONFLICT DO NOTHING;
  SELECT applied_version INTO cur FROM admin.sync_state
   WHERE aggregate_type = p_aggregate_type AND aggregate_id = p_aggregate_id FOR UPDATE;

  IF p_version <= cur THEN
    outcome := 'stale';
  ELSE
    CASE p_topic
      WHEN 'offer.listing_upserted' THEN PERFORM admin._sync_offer_upsert(p_payload);
      WHEN 'offer.listing_removed'  THEN DELETE FROM public.offer_listing WHERE id = (p_payload->>'id')::uuid;
      WHEN 'kyc.policy_changed'     THEN PERFORM admin._sync_kyc(p_event_id, p_payload);
      WHEN 'config.setting_changed' THEN PERFORM admin._sync_config(p_payload);
      WHEN 'kyc.case_decided'       THEN PERFORM admin._sync_kyc_decision(p_payload);
      WHEN 'client.access_changed'  THEN PERFORM admin._sync_client_access(p_payload);
      WHEN 'app.release_policy_changed' THEN PERFORM admin._sync_app_release(p_payload);
      WHEN 'api.channel_policy_changed' THEN PERFORM admin._sync_api_channel(p_payload);
      WHEN 'catalog.published'      THEN PERFORM admin._sync_catalog(p_payload);
    END CASE;
    UPDATE admin.sync_state SET applied_version = p_version, last_event_id = p_event_id, applied_at = now()
     WHERE aggregate_type = p_aggregate_type AND aggregate_id = p_aggregate_id;
    outcome := 'applied';
  END IF;

  INSERT INTO admin.sync_log (event_id, topic, aggregate_type, aggregate_id, aggregate_version, outcome)
  VALUES (p_event_id, p_topic, p_aggregate_type, p_aggregate_id, p_version, outcome)
  ON CONFLICT (event_id) DO NOTHING;
  RETURN outcome;
END $function$;

SELECT admin.migration_applied('20261218260000_product_catalog');

COMMIT;
