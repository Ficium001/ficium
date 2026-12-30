/**
 * A new page opens at its top. The browser does that for real page loads only: in this app the next page would open as
 * far down as the last one was. Going back keeps the browser's place, and a link to a part of a page (#offer) goes there.
 */
import { useLayoutEffect } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";

export function StartAtTop() {
  const { pathname, hash } = useLocation();
  const how = useNavigationType();
  useLayoutEffect(() => {
    if (how !== "POP" && !hash) window.scrollTo({ top: 0, behavior: "instant" });
    // Only another page counts: a tab or a filter changes the address too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  return <Outlet />;
}
