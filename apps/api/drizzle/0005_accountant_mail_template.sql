ALTER TABLE "business_profile" ADD COLUMN "accountant_mail_subject" text DEFAULT 'Račun {številka} – {podjetje}' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_profile" ADD COLUMN "accountant_mail_body" text DEFAULT 'Pozdravljeni,

v prilogi vam pošiljam račun {številka} za {stranka}, izdan {datum}.

Znesek: {znesek} = {znesek EUR} (referenčni tečaj ECB {tečaj} na dan {datum tečaja}).

Lep pozdrav,
{podpisnik}' NOT NULL;