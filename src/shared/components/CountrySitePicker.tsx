import { useEffect, useState } from "react";
import { currentChoice, goToSite, siteChoices } from "@/shared/platform/sites";
import { openCountries, setHome, useHome, type Home } from "@/shared/settings/home";
import { Field } from "@/shared/ui";

/**
 * The client's country, asked before any detail. It fixes the account's currency, and some countries keep their
 * clients' data on their own site: choosing one of those goes there. Nothing is asked while there is one country.
 */
export function CountrySitePicker({ onChoices }: { onChoices?: (asks: boolean) => void }) {
  const here = useHome();
  const [open, setOpen] = useState<Home[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { let on = true; void openCountries().then((l) => { if (on) setOpen(l); }); return () => { on = false; }; }, []);

  // This site's countries by name, and the other sites. Until the server answers: the one we are in.
  const mine = (open?.length ? open : [here]).map((h) => ({ value: h.country, name: h.name, go: () => setHome(h) }));
  const others = siteChoices().filter((c) => c.country !== currentChoice)
    .map((c) => ({ value: `site:${c.country}`, name: c.name, go: () => goToSite(c.country) }));
  const choices = [...mine, ...others];
  const asks = choices.length > 1;
  useEffect(() => { if (open) onChoices?.(asks); }, [open, asks, onChoices]);
  if (!asks) return null;

  return (
    <div className="mb-6">
      <Field label="Your country" htmlFor="country-site" error={failed ? "This phone couldn't save your country. Free some space and try again." : undefined}>
        <select id="country-site" value={here.country}
          onChange={(e) => { try { choices.find((c) => c.value === e.target.value)?.go(); } catch { setFailed(true); } }}
          className="w-full rounded-xl border border-ink/12 bg-white text-ink px-4 py-3.5 text-[16px] outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/20">
          {choices.map((c) => <option key={c.value} value={c.value}>{c.name}</option>)}
        </select>
      </Field>
    </div>
  );
}
