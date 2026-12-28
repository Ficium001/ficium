import { useState } from "react";
import { currentChoice, goToSite, siteChoices } from "@/shared/platform/sites";
import { Field } from "@/shared/ui";

/** The client's country, asked before any detail: some countries keep their clients' data on their own site. */
export function CountrySitePicker() {
  const choices = siteChoices();
  const [failed, setFailed] = useState(false);
  if (choices.length < 2) return null;

  const choose = (country: string) => {
    try { goToSite(country); } catch { setFailed(true); }
  };
  return (
    <div className="mb-6">
      <Field label="Your country" htmlFor="country-site" error={failed ? "This phone couldn't save your country. Free some space and try again." : undefined}>
        <select id="country-site" value={currentChoice} onChange={(e) => choose(e.target.value)}
          className="w-full rounded-xl border border-ink/12 bg-white text-ink px-4 py-3.5 text-[16px] outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/20">
          {choices.map((c) => <option key={c.country} value={c.country}>{c.name}</option>)}
        </select>
      </Field>
    </div>
  );
}
