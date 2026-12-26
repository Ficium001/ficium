// =============================================================
// Ficium KYC — Provider interface
// Every KYC provider must implement this contract.
// To swap providers, change one line in index.ts.
// =============================================================

export interface KycVerifyInput {
  documentType:   "national_id" | "passport" | "drivers_license" | "other";
  documentNumber: string;
  dateOfBirth:    string;
  addressLine1?:  string;
  addressLine2?:  string;
  city?:          string;
  postalCode?:    string;
  country:        string;
  /** Where storage keeps the uploaded ID document */
  idDocumentPath:      string;
  /** Where storage keeps the uploaded selfie */
  selfiePath:          string;
  /** Where storage keeps the uploaded proof of address (optional by policy) */
  proofOfAddressPath?: string;
  /** Nationality (country name) — may differ from country of residence */
  nationality?:        string;
  /** Residence status */
  residenceStatus?:    "citizen" | "permanent_resident" | "work_permit" | "student_permit" | "other";
  /** Whether nationality === country of residence */
  sameNationalityResidence?: boolean;
  /** Where storage keeps work/student permit (if applicable) */
  permitPath?:         string;
}

/** What our server tells the applicant. The checks themselves are kept for Ficium's reviewers, never sent here. */
export interface KycVerifyResult {
  ok:           boolean;
  /** To quote to Ficium's support */
  referenceId?: string;
  /** What to do about it, when it didn't pass */
  reason?:      string;
  /** A person will look at it */
  needsReview?: boolean;
}

export interface KycProvider {
  name: string;
  verify(input: KycVerifyInput): Promise<KycVerifyResult>;
}
