/** The link our source of market rates asks for, wherever they show. */
export const RatesCredit = ({ className = "" }: { className?: string }) => (
  <p className={`text-xs text-muted ${className}`}>
    <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="underline">Rates By Exchange Rate API</a>
  </p>
);
