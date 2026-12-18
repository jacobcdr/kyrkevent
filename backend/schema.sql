-- Database schema for the Event backend (PostgreSQL).
-- Safe to run multiple times (idempotent).

CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  theme TEXT NOT NULL DEFAULT 'default',
  event_start_date DATE,
  event_end_date DATE,
  registration_deadline DATE,
  bas_credit_used BOOLEAN NOT NULL DEFAULT FALSE,
  max_participants INTEGER,
  confirmation_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO events (slug, name)
VALUES ('default', 'Standardevent')
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS user_id INTEGER,
  ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS event_start_date DATE,
  ADD COLUMN IF NOT EXISTS event_end_date DATE,
  ADD COLUMN IF NOT EXISTS registration_deadline DATE,
  ADD COLUMN IF NOT EXISTS bas_credit_used BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS max_participants INTEGER,
  ADD COLUMN IF NOT EXISTS confirmation_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vat_rate_percent INTEGER NOT NULL DEFAULT 25,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verification_token TEXT,
  ADD COLUMN IF NOT EXISTS verification_token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reset_password_token TEXT,
  ADD COLUMN IF NOT EXISTS reset_password_expires_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS admin_trusted_devices (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_trusted_devices_user_token
  ON admin_trusted_devices (user_id, token_hash);

CREATE TABLE IF NOT EXISTS admin_login_challenges (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  device_token_hash TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Befintliga användare (utan verifieringstoken) räknas som verifierade
UPDATE admin_users SET email_verified = TRUE WHERE verification_token IS NULL;

CREATE TABLE IF NOT EXISTS admin_user_profiles (
  user_id INTEGER PRIMARY KEY,
  profile_id TEXT UNIQUE,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  organization TEXT NOT NULL DEFAULT '',
  org_number TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  bg_number TEXT NOT NULL DEFAULT '',
  subscription_plan TEXT NOT NULL DEFAULT 'bas',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE admin_user_profiles
  ADD COLUMN IF NOT EXISTS profile_id TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS org_number TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS subscription_plan TEXT NOT NULL DEFAULT 'bas',
  ADD COLUMN IF NOT EXISTS bas_event_credits INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS premium_activated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS premium_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS premium_avslut_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS vat_exempt BOOLEAN NOT NULL DEFAULT FALSE;

-- En e-postadress får bara kopplas till ett konto (case-insensitive, tom e-post undantagen)
CREATE UNIQUE INDEX IF NOT EXISTS admin_user_profiles_email_lower_unique
  ON admin_user_profiles (LOWER(TRIM(email)))
  WHERE TRIM(email) <> '';

CREATE TABLE IF NOT EXISTS payout_requests (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  profile_id TEXT NOT NULL DEFAULT '',
  organization TEXT NOT NULL DEFAULT '',
  org_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pågår',
  event_ids INTEGER[] NOT NULL DEFAULT '{}',
  event_names TEXT NOT NULL DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payout_requests
  ADD COLUMN IF NOT EXISTS org_number TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS payout_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_amount NUMERIC(12, 2);

CREATE TABLE IF NOT EXISTS event_payout_disbursements (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  is_partial BOOLEAN NOT NULL DEFAULT TRUE,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payout_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
  net_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by_admin_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_payout_disbursements_event
  ON event_payout_disbursements (event_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY,
  event_id INTEGER,
  name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  city TEXT NOT NULL,
  phone TEXT NOT NULL,
  organization TEXT NOT NULL,
  ticket TEXT NOT NULL DEFAULT '',
  terms BOOLEAN NOT NULL DEFAULT FALSE,
  payment_status TEXT NOT NULL DEFAULT 'pending',
  pris TEXT NOT NULL DEFAULT '',
  custom_fields JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_sections (
  event_id INTEGER PRIMARY KEY,
  show_program BOOLEAN NOT NULL DEFAULT TRUE,
  show_place BOOLEAN NOT NULL DEFAULT TRUE,
  show_text BOOLEAN NOT NULL DEFAULT TRUE,
  show_speakers BOOLEAN NOT NULL DEFAULT TRUE,
  show_partners BOOLEAN NOT NULL DEFAULT TRUE,
  show_name BOOLEAN NOT NULL DEFAULT TRUE,
  show_email BOOLEAN NOT NULL DEFAULT TRUE,
  show_phone BOOLEAN NOT NULL DEFAULT TRUE,
  show_city BOOLEAN NOT NULL DEFAULT TRUE,
  show_organization BOOLEAN NOT NULL DEFAULT TRUE,
  show_translate BOOLEAN NOT NULL DEFAULT TRUE,
  show_discount_code BOOLEAN NOT NULL DEFAULT TRUE,
  show_faq BOOLEAN NOT NULL DEFAULT FALSE,
  section_order TEXT,
  form_field_order TEXT,
  section_label_program TEXT DEFAULT '',
  section_label_speakers TEXT DEFAULT '',
  section_label_partners TEXT DEFAULT '',
  section_label_faq TEXT DEFAULT '',
  faq_text TEXT DEFAULT '',
  speakers_layout TEXT NOT NULL DEFAULT 'grid',
  show_gallery BOOLEAN NOT NULL DEFAULT FALSE,
  section_label_gallery TEXT DEFAULT '',
  gallery_mode TEXT NOT NULL DEFAULT 'grid',
  show_social BOOLEAN NOT NULL DEFAULT FALSE,
  invert_text BOOLEAN NOT NULL DEFAULT FALSE,
  invert_program BOOLEAN NOT NULL DEFAULT FALSE,
  invert_faq BOOLEAN NOT NULL DEFAULT FALSE,
  invert_speakers BOOLEAN NOT NULL DEFAULT FALSE,
  invert_partners BOOLEAN NOT NULL DEFAULT FALSE,
  invert_gallery BOOLEAN NOT NULL DEFAULT FALSE,
  invert_place BOOLEAN NOT NULL DEFAULT FALSE,
  invert_form_button BOOLEAN NOT NULL DEFAULT FALSE,
  invert_social BOOLEAN NOT NULL DEFAULT FALSE,
  section_label_social TEXT DEFAULT '',
  social_instagram_url TEXT DEFAULT '',
  social_facebook_url TEXT DEFAULT '',
  social_linkedin_url TEXT DEFAULT '',
  social_show_instagram BOOLEAN NOT NULL DEFAULT TRUE,
  social_show_facebook BOOLEAN NOT NULL DEFAULT TRUE,
  social_show_linkedin BOOLEAN NOT NULL DEFAULT TRUE,
  social_icon_style TEXT NOT NULL DEFAULT 'color',
  social_icon_shape TEXT NOT NULL DEFAULT 'rounded',
  social_caption TEXT DEFAULT ''
);

ALTER TABLE event_sections
  ADD COLUMN IF NOT EXISTS show_name BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_email BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_phone BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_city BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_organization BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_translate BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_discount_code BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_faq BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS section_order TEXT,
  ADD COLUMN IF NOT EXISTS form_field_order TEXT,
  ADD COLUMN IF NOT EXISTS section_label_program TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS section_label_speakers TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS section_label_partners TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS section_label_faq TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS faq_text TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS speakers_layout TEXT NOT NULL DEFAULT 'grid',
  ADD COLUMN IF NOT EXISTS translate_default_language TEXT NOT NULL DEFAULT 'sv',
  ADD COLUMN IF NOT EXISTS show_gallery BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS section_label_gallery TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS gallery_mode TEXT NOT NULL DEFAULT 'grid',
  ADD COLUMN IF NOT EXISTS show_form_button BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS section_label_form_button TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS form_button_width TEXT NOT NULL DEFAULT 'wide',
  ADD COLUMN IF NOT EXISTS faq_collapse BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS show_social BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS section_label_social TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS social_instagram_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS social_facebook_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS social_linkedin_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS social_show_instagram BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS social_show_facebook BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS social_show_linkedin BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS social_icon_style TEXT NOT NULL DEFAULT 'color',
  ADD COLUMN IF NOT EXISTS social_icon_shape TEXT NOT NULL DEFAULT 'rounded',
  ADD COLUMN IF NOT EXISTS social_caption TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS invert_text BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_program BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_faq BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_speakers BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_partners BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_gallery BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_place BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_form_button BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invert_social BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS show_contact BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS section_label_contact TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_organization TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_street TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_postal_code TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_city TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_phone TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_email TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_website TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_note TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS invert_contact BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS event_gallery_images (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  image_url TEXT NOT NULL,
  position INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_custom_fields (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE event_custom_fields
  ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS choice_options TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS max_choices INTEGER,
  ADD COLUMN IF NOT EXISTS min_choices INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS include_in_confirmation BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS event_page_views (
  event_id INTEGER PRIMARY KEY,
  view_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_page_view_hits (
  id BIGSERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  visitor_id TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL DEFAULT 'unknown',
  referrer_type TEXT NOT NULL DEFAULT 'direct',
  referrer_host TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION
);

CREATE INDEX IF NOT EXISTS idx_event_page_view_hits_event_viewed
  ON event_page_view_hits (event_id, viewed_at DESC);

ALTER TABLE event_page_view_hits
  ADD COLUMN IF NOT EXISTS visitor_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS idx_event_page_view_hits_event_visitor
  ON event_page_view_hits (event_id, visitor_id)
  WHERE visitor_id <> '';

CREATE TABLE IF NOT EXISTS site_page_view_hits (
  id BIGSERIAL PRIMARY KEY,
  page_key TEXT NOT NULL DEFAULT 'home',
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  visitor_id TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_site_page_view_hits_page_viewed
  ON site_page_view_hits (page_key, viewed_at DESC);

ALTER TABLE site_page_view_hits
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS referrer_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS referrer_host TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS last_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS organization TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ticket TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS terms BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS pris TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS order_number TEXT,
  ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by_user_id INTEGER,
  ADD COLUMN IF NOT EXISTS discount_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS added_manually BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS program_items (
  id SERIAL PRIMARY KEY,
  event_id INTEGER,
  time_text TEXT NOT NULL,
  description TEXT NOT NULL,
  position INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE program_items
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS position INTEGER;

UPDATE program_items
SET position = sub.pos
FROM (
  SELECT id, ROW_NUMBER() OVER (ORDER BY time_text ASC, id ASC) AS pos
  FROM program_items
) AS sub
WHERE program_items.id = sub.id
  AND program_items.position IS NULL;

CREATE TABLE IF NOT EXISTS place_settings (
  id INTEGER PRIMARY KEY,
  event_id INTEGER,
  address TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE place_settings
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

INSERT INTO place_settings (id, event_id, address, description)
VALUES ((SELECT id FROM events WHERE slug = 'default'), (SELECT id FROM events WHERE slug = 'default'), '', '')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS payment_orders (
  payment_id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  status TEXT NOT NULL,
  booking_id INTEGER,
  booking_ids INTEGER[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS booking_ids INTEGER[];

UPDATE bookings b
SET discount_code = UPPER(TRIM(po.payload->>'discountCode'))
FROM payment_orders po
WHERE po.booking_id = b.id
  AND COALESCE(b.discount_code, '') = ''
  AND COALESCE(TRIM(po.payload->>'discountCode'), '') <> '';

UPDATE bookings b
SET discount_code = UPPER(TRIM(item.elem->>'discountCode'))
FROM payment_orders po
JOIN LATERAL unnest(po.booking_ids) WITH ORDINALITY AS matched(booking_id, ord) ON true
JOIN LATERAL jsonb_array_elements(COALESCE(po.payload->'items', '[]'::jsonb)) WITH ORDINALITY AS item(elem, ord)
  ON item.ord = matched.ord
WHERE b.id = matched.booking_id
  AND COALESCE(b.discount_code, '') = ''
  AND COALESCE(TRIM(item.elem->>'discountCode'), '') <> '';

CREATE TABLE IF NOT EXISTS speakers (
  id SERIAL PRIMARY KEY,
  event_id INTEGER,
  name TEXT NOT NULL,
  bio TEXT NOT NULL,
  image_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE speakers
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS position INTEGER;

UPDATE speakers s
SET position = sub.pos
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY created_at DESC, id DESC) AS pos
  FROM speakers
) AS sub
WHERE s.id = sub.id AND s.position IS NULL;

CREATE TABLE IF NOT EXISTS partners (
  id SERIAL PRIMARY KEY,
  event_id INTEGER,
  name TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE partners
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS position INTEGER;

UPDATE partners p
SET position = sub.pos
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY created_at DESC, id DESC) AS pos
  FROM partners
) AS sub
WHERE p.id = sub.id AND p.position IS NULL;

CREATE TABLE IF NOT EXISTS partner_link_clicks (
  id BIGSERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  partner_id INTEGER NOT NULL,
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partner_link_clicks_event_partner
  ON partner_link_clicks (event_id, partner_id);

CREATE INDEX IF NOT EXISTS idx_partner_link_clicks_event_clicked
  ON partner_link_clicks (event_id, clicked_at DESC);

CREATE TABLE IF NOT EXISTS social_link_clicks (
  id BIGSERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_social_link_clicks_event_platform
  ON social_link_clicks (event_id, platform);

CREATE INDEX IF NOT EXISTS idx_social_link_clicks_event_clicked
  ON social_link_clicks (event_id, clicked_at DESC);

CREATE TABLE IF NOT EXISTS email_footer_clicks (
  id BIGSERIAL PRIMARY KEY,
  event_id INTEGER,
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_footer_clicks_clicked
  ON email_footer_clicks (clicked_at DESC);

CREATE TABLE IF NOT EXISTS event_checkin_access (
  event_id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  pin TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS prices (
  id SERIAL PRIMARY KEY,
  event_id INTEGER,
  name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  max_quantity INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE prices
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS max_quantity INTEGER,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS sales_end_date DATE,
  ADD COLUMN IF NOT EXISTS price_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS show_sales_end_on_card BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS sales_start_date DATE;

INSERT INTO prices (event_id, name, amount, position)
SELECT * FROM (VALUES
  ((SELECT id FROM events WHERE slug = 'default'), 'Student', 199, 1),
  ((SELECT id FROM events WHERE slug = 'default'), 'Ordinarie', 399, 2),
  ((SELECT id FROM events WHERE slug = 'default'), 'Premium', 899, 3)
) AS v(event_id, name, amount, position)
WHERE NOT EXISTS (SELECT 1 FROM prices WHERE event_id = (SELECT id FROM events WHERE slug = 'default'));

CREATE TABLE IF NOT EXISTS hero_section (
  id INTEGER PRIMARY KEY,
  event_id INTEGER,
  title TEXT NOT NULL,
  body_html TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT ''
);

ALTER TABLE hero_section
  ADD COLUMN IF NOT EXISTS event_id INTEGER,
  ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS video_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS background_kind TEXT NOT NULL DEFAULT 'image',
  ADD COLUMN IF NOT EXISTS show_event_name BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_cta_button BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_date_place BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS cta_button_width TEXT NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS show_event_time BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS event_time_text TEXT NOT NULL DEFAULT '';

INSERT INTO hero_section (id, event_id, title, body_html, image_url)
VALUES (
  (SELECT id FROM events WHERE slug = 'default'),
  (SELECT id FROM events WHERE slug = 'default'),
  '',
  '',
  ''
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS discount_codes (
  id SERIAL PRIMARY KEY,
  event_id INTEGER,
  code TEXT NOT NULL UNIQUE,
  percent INTEGER NOT NULL,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE discount_codes
  ADD COLUMN IF NOT EXISTS event_id INTEGER;

ALTER TABLE discount_codes DROP CONSTRAINT IF EXISTS discount_codes_code_key;

CREATE UNIQUE INDEX IF NOT EXISTS discount_codes_event_code_unique
  ON discount_codes (event_id, code);

UPDATE bookings
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE program_items
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE prices
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE speakers
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE partners
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE place_settings
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE hero_section
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

UPDATE discount_codes
SET event_id = (SELECT id FROM events WHERE slug = 'default')
WHERE event_id IS NULL;

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_settings (key, value)
VALUES (
  'service_fee_tiers',
  '[
    {"minAmount": 0, "maxAmount": 499, "fee": 15},
    {"minAmount": 500, "maxAmount": 999, "fee": 25},
    {"minAmount": 1000, "maxAmount": 2000, "fee": 35},
    {"minAmount": 2001, "maxAmount": null, "fee": 45}
  ]'::jsonb
)
ON CONFLICT (key) DO NOTHING;
