import { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, ArrowLeft, Camera, ShieldCheck, MapPin, FileText, Globe, ScanLine, CheckCircle2 } from "lucide-react";
import { submitKyc, getKycRequirements, STRICT_REQUIREMENTS, type KycRequirements } from "../api/kyc";
import { scanIdDocument, claimSignupId } from "../../../shared/lib/kycScan";
import { useAppSettings } from "../../../shared/settings/appSettings";
import { supabase , getCachedUser } from "../../../shared/lib/supabase";
import { Button, Card, Field, Input, Select, UploadZone, DocumentCapture, ScanStatusBanner } from "../../../shared/ui";

/* ---------- Schema ---------- */

const schema = z.object({
  documentType: z.enum(["national_id", "passport", "drivers_license", "other"], {
    message: "Select a document type",
  }),
  documentNumber: z.string().trim().min(4, "Document number is too short").max(40),
  dateOfBirth: z.string().min(1, "Date of birth is required").refine((s) => {
    const d = new Date(s);
    if (isNaN(d.getTime())) return false;
    const age = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
    return age >= 18 && age <= 120;
  }, "You must be at least 18 years old"),
  // Nationality / residency
  sameNationalityResidence: z.boolean(),
  nationality: z.string().min(2, "Nationality is required"),
  residenceStatus: z.enum(["citizen", "permanent_resident", "work_permit", "student_permit", "other"]),
  // Address
  // Whether these are mandatory is admin policy (kyc_form_requirements):
  // enforced in Kyc() below and again by the server.
  addressLine1: z.string().trim().max(200).optional().or(z.literal("")),
  addressLine2: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  postalCode: z.string().trim().max(20).optional().or(z.literal("")),
  country: z.string().min(2, "Country is required"),
});

type FormData = z.infer<typeof schema>;


/* ---------- Page ---------- */

export default function Kyc() {
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [permitFile, setPermitFile] = useState<File | null>(null);
  const [verifyStep, setVerifyStep] = useState<string | null>(null);
  const [scanState, setScanState] = useState<"idle" | "scanning" | "done" | "error">("idle");
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [req, setReq] = useState<KycRequirements>(STRICT_REQUIREMENTS);
  const reqRef = useRef(req);
  useEffect(() => { reqRef.current = req; }, [req]);
  // The NIC photo scanned at signup, already in the borrower's KYC folder.
  const [signupIdPath, setSignupIdPath] = useState<string | null>(null);
  // Offered countries: admin setting kyc.countries.
  const settings = useAppSettings();
  const COUNTRIES = settings["kyc.countries"];
  const uploadMb = settings["kyc.upload_max_mb"];

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: (values, ctx, opts) => zodResolver(schema.superRefine((d, c) => {
      const r = reqRef.current;
      if (r.address_line1 && (d.addressLine1 ?? "").trim().length < 2)
        c.addIssue({ code: "custom", path: ["addressLine1"], message: "Address is required" });
      if (r.city && !(d.city ?? "").trim())
        c.addIssue({ code: "custom", path: ["city"], message: "City is required" });
      if (r.postal_code && !(d.postalCode ?? "").trim())
        c.addIssue({ code: "custom", path: ["postalCode"], message: "Postal code is required" });
    }))(values, ctx, opts),
    mode: "onTouched",
    defaultValues: {
      country: "Mauritius",
      nationality: "Mauritius",
      sameNationalityResidence: true,
      residenceStatus: "citizen",
    },
  });

  const sameNatRes     = useWatch({ control, name: "sameNationalityResidence" });
  const residenceStatus = useWatch({ control, name: "residenceStatus" });
  const needsPermit    = residenceStatus === "work_permit" || residenceStatus === "student_permit";

  // If date of birth was already captured at signup (via the "Scan NIC"
  // step there), pre-fill it here so the person isn't asked twice.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: authData } = await getCachedUser();
      const userId = authData.user?.id;
      if (!userId) return;
      const [{ data }, requirements, signupId] = await Promise.all([
        supabase.from("clients").select("date_of_birth").eq("id", userId).single(),
        getKycRequirements(),
        claimSignupId(),
      ]);
      if (cancelled) return;
      setReq(requirements);
      if (data?.date_of_birth) {
        setValue("dateOfBirth", data.date_of_birth, { shouldValidate: true });
      }
      if (signupId.found) {
        setSignupIdPath(signupId.idPath);
        setValue("documentType", signupId.documentType ?? "national_id", { shouldValidate: true });
        if (signupId.documentNumber) {
          setValue("documentNumber", signupId.documentNumber, { shouldValidate: true });
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Fires as soon as the ID photo is selected — scans it for a document
   * number (and date of birth, if legible) and pre-fills those fields.
   * Non-blocking and best-effort: the user can always type or correct
   * anything by hand, and the full verify pipeline re-checks everything
   * at submission regardless.
   */
  const runScan = async (file: File) => {
    setScanState("scanning");
    setScanMessage(null);
    try {
      const result = await scanIdDocument(file);
      if (result.found && (result.documentNumber || result.dateOfBirth)) {
        if (result.documentNumber) {
          setValue("documentNumber", result.documentNumber, { shouldValidate: true, shouldDirty: true });
        }
        if (result.dateOfBirth) {
          setValue("dateOfBirth", result.dateOfBirth, { shouldValidate: true, shouldDirty: true });
        }
        setScanState("done");
        setScanMessage(
          result.documentNumberConfidence === "high" || result.confidence === "high"
            ? "Details detected from your ID — please confirm they're correct."
            : "Possible details detected — please double-check them."
        );
      } else {
        setScanState("error");
        setScanMessage((result as { reason?: string }).reason ?? "Couldn't read a document number from this photo. Please enter it manually below.");
      }
    } catch {
      setScanState("error");
      setScanMessage("Scan failed. Please enter your document number manually below.");
    }
  };

  const onSubmit = async (data: FormData) => {
    setSubmitError(null);

    const useSignupId = !idFile && !!signupIdPath;
    if (!idFile && !useSignupId) { setSubmitError("Please upload an image of your ID document."); return; }
    if (!selfieFile){ setSubmitError("Please take a selfie for verification."); return; }
    if (req.proof_of_address && !proofFile) { setSubmitError("Please upload a proof of address document."); return; }
    if (req.permit && needsPermit && !permitFile) { setSubmitError("Please upload your work or student permit."); return; }

    setVerifyStep("Uploading documents securely…");
    await new Promise(r => setTimeout(r, 400));
    setVerifyStep("Verifying identity document…");
    await new Promise(r => setTimeout(r, 600));
    setVerifyStep("Matching face to ID…");
    await new Promise(r => setTimeout(r, 500));
    if (proofFile) {
      setVerifyStep("Checking proof of address…");
      await new Promise(r => setTimeout(r, 400));
    }
    setVerifyStep("Running fraud checks…");
    const result = await submitKyc({
      documentType:       data.documentType,
      documentNumber:     data.documentNumber,
      dateOfBirth:        data.dateOfBirth,
      idFile:             idFile ?? undefined,
      idPath:             useSignupId ? signupIdPath ?? undefined : undefined,
      selfieFile,
      proofOfAddressFile: proofFile ?? undefined,
      addressLine1:       data.addressLine1 || undefined,
      addressLine2:       data.addressLine2 || undefined,
      city:               data.city || undefined,
      postalCode:         data.postalCode   || undefined,
      country:            data.country,
      nationality:        data.sameNationalityResidence ? data.country : data.nationality,
      residenceStatus:    data.residenceStatus,
      sameNationalityResidence: data.sameNationalityResidence,
      permitFile:         permitFile || undefined,
    });

    setVerifyStep(null);
    if (!result.ok) { setSubmitError(result.error); return; }
    navigate(result.needsReview ? "/onboarding/kyc-pending" : "/onboarding/dossier");
  };

  return (
    <>
    {verifyStep && (
      <div className="fixed inset-0 bg-ink/60 backdrop-blur-xs z-50 flex flex-col items-center justify-center gap-6 px-8">
        <div className="w-14 h-14 rounded-full border-4 border-white/20 border-t-white animate-spin" />
        <div className="text-center">
          <p className="text-white font-semibold text-lg">{verifyStep}</p>
          <p className="text-white/60 text-sm mt-1">This usually takes 10–20 seconds</p>
        </div>
        <div className="flex gap-2 mt-2">
          {["Uploading", "Identity", "Face", "Address", "Fraud"].map((s, i) => (
            <div key={i} className={[
              "h-1.5 w-8 rounded-full transition-all duration-500",
              verifyStep.toLowerCase().includes(s.toLowerCase()) ? "bg-white" : "bg-white/25"
            ].join(" ")} />
          ))}
        </div>
      </div>
    )}
    <div className="min-h-screen bg-paper px-5 py-8 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-[520px]">
        <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink transition-colors mb-6 sm:mb-8">
          <ArrowLeft size={16} /> Back
        </Link>

        <div className="flex items-center gap-2 mb-2">
          <div className="h-1 w-8 rounded-pill bg-ficium" />
          <div className="h-1 w-8 rounded-pill bg-ficium" />
          <div className="h-1 w-8 rounded-pill bg-ink/10" />
          <span className="ml-2 text-xs text-muted">Step 2 of 3</span>
        </div>

        <h1 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold mt-4">
          Verify your identity
        </h1>
        <p className="text-sm sm:text-base text-muted mt-2 mb-8 sm:mb-10">
          We need to confirm who you are before banks can bid on your requests.
          Your details stay encrypted and private.
        </p>

        <Card>
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">

            {/* ── IDENTITY DOCUMENT ── */}
            <div className="text-xs font-bold tracking-[0.08em] uppercase text-muted -mb-1">
              Identity document
            </div>

            <Field label="Document type" htmlFor="documentType" error={errors.documentType?.message}>
              <Select id="documentType" defaultValue="" invalid={!!errors.documentType} {...register("documentType")}>
                <option value="" disabled>Choose a document</option>
                <option value="national_id">National ID</option>
                <option value="passport">Passport</option>
                <option value="drivers_license">Driver's License</option>
                <option value="other">Other</option>
              </Select>
            </Field>

            <Field
              label="Document number"
              htmlFor="documentNumber"
              error={errors.documentNumber?.message}
              hint={
                !errors.documentNumber && scanState === "done"
                  ? "Auto-filled from your ID scan below — double-check it's correct."
                  : "Type it in, or scan your ID below to auto-fill this."
              }
            >
              <Input id="documentNumber" type="text" autoComplete="off" placeholder="e.g. J2808952501F"
                invalid={!!errors.documentNumber}
                {...register("documentNumber", {
                  onChange: () => { if (scanState !== "idle") setScanState("idle"); },
                })} />
            </Field>

            <Field label="Date of birth" htmlFor="dateOfBirth" error={errors.dateOfBirth?.message}>
              <Input id="dateOfBirth" type="date" invalid={!!errors.dateOfBirth} {...register("dateOfBirth")} />
            </Field>

            {signupIdPath && !idFile ? (
              <div className="flex items-start gap-3 px-3.5 py-3 bg-ficium/4 border border-ficium/15 rounded-xl">
                <CheckCircle2 size={20} className="text-ficium shrink-0 mt-0.5" />
                <div className="text-[13px] text-ink/80 leading-relaxed">
                  <p className="font-semibold text-ink">Using the ID you scanned when you signed up</p>
                  <p>No need to scan it again.{" "}
                    <button type="button" className="text-ficium underline" onClick={() => setSignupIdPath(null)}>
                      Use a different photo
                    </button>
                  </p>
                </div>
              </div>
            ) : (
              <DocumentCapture icon={<ScanLine size={20} />} title="Scan your ID document"
                hint="The front of your card. We crop it to the card and read your document number."
                file={idFile} shape="card"
                onFile={(f) => { setIdFile(f); if (f) { void runScan(f); } else { setScanState("idle"); setScanMessage(null); } }}
                inputId="idFile" />
            )}

            {scanState !== "idle" && (
              <ScanStatusBanner state={scanState} message={scanMessage} scanningLabel="Scanning ID for your document number…" />
            )}

            <UploadZone icon={<Camera size={20} />} title="Selfie verification"
              hint="A clear front-facing photo of you, in good light."
              file={selfieFile} onFile={setSelfieFile} inputId="selfieFile" capture="user" />

            {/* ── NATIONALITY & RESIDENCY ── */}
            <div className="pt-2 -mb-1 text-xs font-bold tracking-[0.08em] uppercase text-muted flex items-center gap-1.5">
              <Globe size={12} /> Nationality & residency
            </div>

            {/* Same nationality / residence toggle */}
            <label className="flex items-center gap-3 cursor-pointer select-none">
              <input type="checkbox" {...register("sameNationalityResidence")}
                className="w-4 h-4 rounded-sm border-ink/20 text-ficium focus:ring-ficium/30 cursor-pointer" />
              <span className="text-sm text-ink">My nationality and country of residence are the same</span>
            </label>

            {/* Nationality — only shown when different */}
            {!sameNatRes && (
              <Field label="Nationality" htmlFor="nationality" error={errors.nationality?.message}>
                <Select id="nationality" invalid={!!errors.nationality} {...register("nationality")}>
                  {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
              </Field>
            )}

            <Field label="Residence status" htmlFor="residenceStatus" error={errors.residenceStatus?.message}>
              <Select id="residenceStatus" invalid={!!errors.residenceStatus} {...register("residenceStatus")}>
                <option value="citizen">Citizen</option>
                <option value="permanent_resident">Permanent Resident</option>
                <option value="work_permit">Work Permit Holder</option>
                <option value="student_permit">Student Permit Holder</option>
                <option value="other">Other</option>
              </Select>
            </Field>

            {/* Permit upload — conditional */}
            {needsPermit && (
              <DocumentCapture
                icon={<FileText size={20} />}
                title={`${residenceStatus === "work_permit" ? "Scan your work permit" : "Scan your student permit"}${req.permit ? "" : " (optional)"}`}
                hint={`Your valid permit, cropped to the page. Or upload a JPG, PNG or PDF, max ${uploadMb} MB.`}
                file={permitFile} shape="page"
                onFile={setPermitFile}
                inputId="permitFile"
                accept="image/jpeg,image/png,application/pdf"
              />
            )}

            {/* ── ADDRESS ── */}
            <div className="pt-2 -mb-1 text-xs font-bold tracking-[0.08em] uppercase text-muted flex items-center gap-1.5">
              <MapPin size={12} /> Address
            </div>

            <Field label="Address line 1" htmlFor="addressLine1" optional={!req.address_line1} error={errors.addressLine1?.message}>
              <Input id="addressLine1" type="text" autoComplete="address-line1" placeholder="Street + number"
                invalid={!!errors.addressLine1} {...register("addressLine1")} />
            </Field>

            <Field label="Address line 2" htmlFor="addressLine2" optional error={errors.addressLine2?.message}>
              <Input id="addressLine2" type="text" autoComplete="address-line2" placeholder="Apartment, floor, etc."
                invalid={!!errors.addressLine2} {...register("addressLine2")} />
            </Field>

            <div className="grid grid-cols-[1fr_120px] gap-3">
              <Field label="City" htmlFor="city" optional={!req.city} error={errors.city?.message}>
                <Input id="city" type="text" autoComplete="address-level2"
                  invalid={!!errors.city} {...register("city")} />
              </Field>
              <Field label="Postal code" htmlFor="postalCode" optional={!req.postal_code} error={errors.postalCode?.message}>
                <Input id="postalCode" type="text" autoComplete="postal-code" {...register("postalCode")} />
              </Field>
            </div>

            <Field label="Country of residence" htmlFor="country" error={errors.country?.message}>
              <Select id="country" invalid={!!errors.country} {...register("country")}>
                {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>

            {/* ── PROOF OF ADDRESS ── */}
            <div className="pt-2 -mb-1 text-xs font-bold tracking-[0.08em] uppercase text-muted flex items-center gap-1.5">
              <FileText size={12} /> Proof of address{!req.proof_of_address && <span className="normal-case tracking-normal font-normal">(optional)</span>}
            </div>

            <DocumentCapture
              icon={<FileText size={20} />}
              title="Scan your proof of address"
              hint={`Utility bill, bank statement or official letter dated within 3 months. If your utility bill is not in your name, use your bank statement instead. Or upload a JPG, PNG or PDF, max ${uploadMb} MB.`}
              file={proofFile} shape="page"
              onFile={setProofFile}
              inputId="proofFile"
              accept="image/jpeg,image/png,application/pdf"
            />

            {/* Privacy reassurance */}
            <div className="flex gap-3 px-3.5 py-3 bg-ficium/4 border border-ficium/15 rounded-xl">
              <ShieldCheck size={20} className="text-ficium shrink-0 mt-0.5" />
              <p className="text-[13px] text-ink/80 leading-relaxed">
                Your documents are encrypted and only used for verification. Banks never see them.
              </p>
            </div>

            {submitError && (
              <div role="alert" className="px-3.5 py-3 bg-danger-soft border border-danger-line text-danger-strong rounded-xl text-[13px]">
                {submitError}
              </div>
            )}

            <Button type="submit" size="lg" loading={isSubmitting}
              rightIcon={!isSubmitting && <ArrowRight size={18} />} fullWidth className="mt-2">
              {isSubmitting ? "Verifying…" : "Continue"}
            </Button>
          </form>
        </Card>
      </div>
    </div>
    </>
  );
}
