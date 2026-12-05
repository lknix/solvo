-- Defaults name no one: {podjetje} and {podpisnik} are filled from the business profile. Existing rows keep their text.
ALTER TABLE "business_profile" ALTER COLUMN "accountant_mail_subject" SET DEFAULT 'Račun {številka} – {podjetje}';--> statement-breakpoint
ALTER TABLE "business_profile" ALTER COLUMN "accountant_mail_body" SET DEFAULT 'Pozdravljeni,

v prilogi vam pošiljam račun {številka} za {stranka}, izdan {datum}.

Znesek: {znesek} = {znesek EUR} (referenčni tečaj ECB {tečaj} na dan {datum tečaja}).

Lep pozdrav,
{podpisnik}';
