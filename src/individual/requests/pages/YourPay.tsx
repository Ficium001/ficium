/** What the client earns and repays, to see which offers fit. The same facts a loan request asks for, kept in the same profile. */
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { LoadError, PageShell } from "@/shared/ui";
import { useCatalog } from "../catalog/useCatalog";
import { IncomeStep } from "../income/IncomeStep";
import { useIncome } from "../income/income";

export default function YourPay() {
  const navigate = useNavigate(), opened = useLocation().key === "default";
  const { catalog } = useCatalog();
  const income = useIncome(true);
  const back = () => (opened ? void navigate("/offers", { replace: true }) : void navigate(-1));

  return (
    <PageShell max="600px">
      <button type="button" onClick={back} className="inline-flex items-center gap-1.5 min-h-11 mb-2 text-[14px] text-muted hover:text-ink"><ArrowLeft size={16} aria-hidden /> Back</button>
      <h1 className="sr-only">Your pay</h1>
      <LoadError what="Your pay" of={[income]} />
      {income.isLoading && <div role="status" aria-label="Loading" className="grid place-items-center py-24"><Loader2 size={28} className="text-ficium animate-spin" /></div>}
      {income.data && <IncomeStep saved={income.data} ask={{ productType: "", amount: 0, termMonths: 0 }} ratePct={0} fx={catalog.fx} onDone={back} />}
    </PageShell>
  );
}
