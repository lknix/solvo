import type * as t from '../db/schema.ts';

type Profile = typeof t.businessProfile.$inferSelect;

/** Business profile fields every issued invoice prints (header, signature block and footer), with their labels. */
export const REQUIRED_BUSINESS_DETAILS = {
  legalName: 'legal name',
  shortName: 'short name',
  addressLines: 'address',
  footerAddress: 'footer address',
  vatId: 'VAT ID',
  registrationNo: 'registration no.',
  email: 'email',
  signatoryName: 'signatory',
} as const satisfies Partial<Record<keyof Profile, string>>;

export type BusinessDetail = keyof typeof REQUIRED_BUSINESS_DETAILS;

/** The required fields still empty: an invoice can't be numbered and sent until this is empty. */
export function missingBusinessDetails(p: Profile): BusinessDetail[] {
  return (Object.keys(REQUIRED_BUSINESS_DETAILS) as BusinessDetail[]).filter((k) => {
    const v = p[k];
    return Array.isArray(v) ? !v.some((l) => l.trim()) : !v.trim();
  });
}

export const describeMissing = (missing: BusinessDetail[]) => missing.map((k) => REQUIRED_BUSINESS_DETAILS[k]).join(', ');
