import { Fragment, useEffect, type ReactNode } from "react";
import { settleHome, useHome } from "@/shared/settings/home";

/** Draws every screen again when the home market changes: amounts, dates and rules are read as they are drawn. */
export function HomeGate({ children }: { children: ReactNode }) {
  const { country } = useHome();
  useEffect(() => { void settleHome(); }, []);
  return <Fragment key={country}>{children}</Fragment>;
}
