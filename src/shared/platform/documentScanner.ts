/**
 * @module shared/platform/documentScanner
 * The phone's own document scanner in the app shell: Google ML Kit on Android,
 * Apple VisionKit on iOS. Finds the document's edges, corrects perspective and
 * crops the background away, on the device.
 *
 * KYC evidence must stay faithful, so it runs in crop/rotate-only mode: no
 * filters, no ML "cleaning" (that erases fingers and stains, i.e. alters the
 * document), no brightness or contrast changes.
 *
 * Returns the scanned page as a JPEG File, null if the user cancelled, or
 * "unavailable" (browser, or a device without the scanner, such as one without
 * Google Play services) so the caller can fall back to the camera frame.
 */
import { isNativeApp } from "./runtime";

export async function scanWithNativeScanner(name: string): Promise<File | null | "unavailable"> {
  if (!isNativeApp()) return "unavailable";
  try {
    const { DocumentScanner, ResponseType, ScannerMode, ScanDocumentResponseStatus } =
      await import("@capgo/capacitor-document-scanner");
    const r = await DocumentScanner.scanDocument({
      maxNumDocuments: 1,
      responseType: ResponseType.Base64,
      scannerMode: ScannerMode.Base,
      letUserAdjustCrop: true,
      croppedImageQuality: 92,
      brightness: 0,
      contrast: 1,
    });
    if (r.status === ScanDocumentResponseStatus.Cancel) return null;
    const b64 = r.scannedImages?.[0];
    if (!b64) return null;
    const bytes = Uint8Array.from(atob(b64.replace(/^data:image\/\w+;base64,/, "")), (c) => c.charCodeAt(0));
    return new File([bytes], `${name}.jpg`, { type: "image/jpeg" });
  } catch (e) {
    // A user cancel can also surface as an error on some versions.
    if (e instanceof Error && /cancel/i.test(e.message)) return null;
    return "unavailable";
  }
}
