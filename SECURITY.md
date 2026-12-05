# Security policy

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/lknix/solvo/security/advisories/new), not in a
public issue. You'll get a reply within a week.

Things that matter most here:

- anything that lets an API token (an agent) approve or send an invoice, change settings or manage tokens;
- reading or changing data without the allowed account's session;
- leaking the stored Google refresh token, or using the Drive/Gmail access beyond `drive.file` and `gmail.send`;
- sending an invoice twice, or giving two invoices the same number.
