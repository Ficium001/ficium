/**
 * The minimum password length set in the app admin site
 * (security.password_min_length), for forms. Never below 8, whatever arrives.
 *
 * Supabase Auth has its own minimum in the project settings; keep it at or
 * below this value, or users will meet two different rules.
 */
import { useEffect, useRef } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import type { FieldValues, Resolver } from "react-hook-form";
import type { z } from "zod";
import { useAppSettings } from "./appSettings";

const PASSWORD_FLOOR = 8;

export function usePasswordMin(): number {
  return Math.max(PASSWORD_FLOOR, useAppSettings()["security.password_min_length"]);
}

/**
 * A zod resolver that also requires `field` to be at least the admin-set
 * length. The length is read when the form validates, so it follows the
 * setting once it has loaded.
 */
export function usePasswordMinResolver<T extends FieldValues>(schema: z.ZodType<T>, field: keyof T & string): Resolver<T> {
  const min = usePasswordMin();
  const minRef = useRef(min);
  useEffect(() => { minRef.current = min; }, [min]);
  return (values, ctx, opts) => {
    const withMin = schema.superRefine((d, c) => {
      const v = (d as Record<string, unknown>)[field];
      if (typeof v === "string" && v.length > 0 && v.length < minRef.current) {
        c.addIssue({ code: "custom", path: [field], message: `At least ${minRef.current} characters` });
      }
    });
    // zodResolver's generics don't line up with a generic schema; the shapes are the same.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (zodResolver as any)(withMin)(values, ctx, opts);
  };
}
