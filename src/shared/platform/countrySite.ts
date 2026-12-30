/** A country whose clients' data must stay there: its own address, API, database and sign-in (docs/COUNTRY_SITES.md). */
export type CountrySite = {
  country: string;
  name: string;
  appUrl: string;
  apiUrl: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  portalUrl?: string;
};
