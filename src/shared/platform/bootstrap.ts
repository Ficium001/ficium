/**
 * @module shared/platform/bootstrap
 * Native-only wiring, run once at startup. A no-op in the browser, and the
 * plugins it needs are loaded lazily so the web bundle does not grow.
 */
import { isNativeApp } from "./runtime";
import { handleDeepLink, type AppRouter } from "./deepLinks";

/** Android's back button leaves the app from here, instead of going back through sign-in. */
const HOME = "/dashboard";
/** iOS reports the link that started the app twice: as the launch link, and as an event. */
const SAME_LINK_MS = 3_000;

export async function bootstrapNative(router: AppRouter): Promise<void> {
  if (!isNativeApp()) return;
  const { App } = await import("@capacitor/app");

  let last = { url: "", at: 0 };
  const open = (url: string) => {
    if (url === last.url && Date.now() - last.at < SAME_LINK_MS) return;
    last = { url, at: Date.now() };
    void handleDeepLink(url, router);
  };

  // Listen first: opening the launch link can take a while (it may sign someone in), and the back button must work
  // meanwhile. The app goes to the background rather than closing, so it comes back as it was.
  await App.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack && window.location.pathname !== HOME) window.history.back();
    else void App.minimizeApp();
  });
  await App.addListener("appUrlOpen", ({ url }) => open(url));

  const launch = await App.getLaunchUrl();
  if (launch?.url) open(launch.url);
}
