import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { SupplierOnboardingRepository } from "@/application/ports/SupplierOnboardingRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private", Pragma: "no-cache" },
});
const applicationSchema = z.object({
  legalName: z.string().trim().min(1).max(300),
  registrationNumber: z.string().trim().min(1).max(120),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).transform(value => value.toUpperCase()),
  website: z.string().trim().url().max(500).refine(value => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Website must use HTTP or HTTPS").nullable().optional(),
  contactEmail: z.string().trim().email().max(320).transform(value => value.toLowerCase()),
}).strict();

export interface SupplierOnboardingRequestHandlerOptions {
  authenticator: BimSessionAuthenticator;
  repository: SupplierOnboardingRepository;
  now?: () => Date;
  createId?: () => string;
}

/** Applicant-only API. Review, supplier creation and membership grants are intentionally absent. */
export const createSupplierOnboardingRequestHandler = (options: SupplierOnboardingRequestHandlerOptions) => {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? randomUUID;
  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (path !== "/api/v1/market/supplier-onboarding/applications") return json({ code: "SUPPLIER_ONBOARDING_ROUTE_NOT_FOUND" },404);
    if (request.method !== "GET" && request.method !== "POST") return json({ code: "METHOD_NOT_ALLOWED" },405);
    const write = request.method === "POST";
    const identity = await options.authenticator.authenticate(request,write ? "write" : "read");
    if (!identity?.ownerId) return json({ code: "UNAUTHENTICATED" },401);
    try {
      if (!write) return json({ applications: await options.repository.listOwn(identity.ownerId) });
      if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ code: "JSON_REQUIRED" },415);
      const key = request.headers.get("idempotency-key")?.trim() ?? "";
      if (!key || key.length > 128) return json({ code: "IDEMPOTENCY_KEY_REQUIRED" },400);
      let body: unknown;
      try { body = await request.json(); } catch { return json({ code: "SUPPLIER_APPLICATION_INVALID" },400); }
      const parsed = applicationSchema.safeParse(body);
      if (!parsed.success) return json({ code: "SUPPLIER_APPLICATION_INVALID" },400);
      const result = await options.repository.submit({
        applicationId: createId(), applicantUserId: identity.ownerId, idempotencyKey: key,
        legalName: parsed.data.legalName, registrationNumber: parsed.data.registrationNumber,
        countryCode: parsed.data.countryCode, website: parsed.data.website ?? null,
        contactEmail: parsed.data.contactEmail, submittedAt: now().toISOString(),
      });
      return json({ ...result.application, replayed: result.replayed },result.replayed ? 200 : 201);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/idempotency key.*different payload|already exists or conflicts/i.test(message)) {
        return json({ code: "SUPPLIER_APPLICATION_CONFLICT", message: "The application conflicts with an existing submission." },409);
      }
      return json({ code: "SUPPLIER_ONBOARDING_UNAVAILABLE", message: "Supplier onboarding is temporarily unavailable." },500);
    }
  };
};
