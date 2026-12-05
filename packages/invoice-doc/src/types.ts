/** Everything the invoice layout prints. All values are already formatted for display. */
export type InvoiceDocData = {
  /** "009-2026" */
  number: string;
  /** Drafts show "(draft)" after the number and a DRAFT watermark. */
  provisional: boolean;
  business: {
    legalName: string;
    shortName: string;
    addressLines: string[];
    /** One-line address for the footer, e.g. "Trubarjeva 1, Ljubljana". */
    footerAddress: string;
    vatId: string;
    registrationNo: string;
    email: string;
    signatoryName: string;
    signatoryTitle: string;
    /** PNG as a data: URL, or null to leave the signature space empty. */
    signaturePng: string | null;
  };
  client: { name: string; addressLines: string[] };
  /** "2026/09/30" */
  dates: { issue: string; completed: string; due: string };
  currency: string;
  lines: { description: string; amount: string }[];
  total: string;
  /** "8,806.69", or null for EUR invoices. */
  eurTotal: string | null;
  /** Fully substituted legal note (the "{eur}" placeholder is already replaced). */
  legalNote: string;
  payment: {
    intro: string;
    accountHolder: string;
    accountNumber: string;
    routingNumber: string | null;
    bic: string | null;
  };
};
