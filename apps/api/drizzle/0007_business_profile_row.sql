-- There is exactly one business profile. A fresh install starts with an empty one, filled in from
-- Settings; approval refuses until the essentials are there. Existing installs keep theirs.
INSERT INTO "business_profile" ("id", "legal_name", "short_name", "address_lines", "footer_address", "vat_id", "registration_no", "email", "signatory_name", "signatory_title")
VALUES (1, '', '', '[]'::jsonb, '', '', '', '', '', '')
ON CONFLICT ("id") DO NOTHING;
