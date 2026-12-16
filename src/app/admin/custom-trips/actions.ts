"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { stampBookingWithUser } from "@/lib/auth/stampBookingWithUser";
import { deleteR2Object, presignR2Put, r2KeyFromUrl } from "@/lib/r2";
import {
  fetchCustomTrip,
  generateAccessToken,
  generateCustomTripRef,
  tripPaymentsTable,
  tripsTable,
} from "@/lib/custom-trips/server";
import { CUSTOM_TRIP_STATUSES, MANUAL_PAYMENT_METHODS, type CustomTripStatus, type DownloadMode } from "@/lib/custom-trips/shared";
import { parseQuotePdf, type ParsedQuote } from "@/lib/custom-trips/parseQuotePdf";
import { sendCustomTripReceipt } from "@/lib/email/sendCustomTripReceipt";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");

const TripSchema = z
  .object({
    title: z.string().trim().min(2, "Add a trip title").max(160),
    startDate: isoDate.nullable(),
    endDate: isoDate.nullable(),
    travellers: z.number().int().positive().max(500).nullable(),
    contactName: z.string().trim().min(2, "Add the client's name").max(120),
    contactEmail: z.union([z.string().trim().email("Email looks wrong"), z.literal("")]).nullable(),
    contactPhone: z.string().trim().min(7, "Add the client's phone number").max(30),
    totalAmount: z.number().int("Use whole rupees").positive("Total must be more than 0"),
    advanceAmount: z.number().int("Use whole rupees").min(0),
    inclusions: z.array(z.string().trim().min(1).max(300)).max(40),
    exclusions: z.array(z.string().trim().min(1).max(300)).max(40),
    itinerary: z
      .array(z.object({ title: z.string().trim().max(120), items: z.array(z.string().trim().min(1).max(300)).max(40) }))
      .max(60),
    notes: z.string().trim().max(4000).nullable(),
  })
  .refine((t) => t.advanceAmount <= t.totalAmount, { message: "Advance cannot be more than the total", path: ["advanceAmount"] })
  .refine((t) => !t.startDate || !t.endDate || t.endDate >= t.startDate, { message: "End date is before the start date", path: ["endDate"] });

export type CustomTripInput = z.input<typeof TripSchema>;

function toRow(t: z.output<typeof TripSchema>) {
  return {
    title: t.title,
    start_date: t.startDate,
    end_date: t.endDate,
    travellers: t.travellers,
    contact_name: t.contactName,
    contact_email: t.contactEmail || null,
    contact_phone: t.contactPhone,
    total_amount: t.totalAmount,
    advance_amount: t.advanceAmount,
    inclusions: t.inclusions,
    exclusions: t.exclusions,
    itinerary: t.itinerary.filter((d) => d.title || d.items.length > 0),
    notes: t.notes || null,
  };
}

function firstIssue(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Check the form and try again";
}

function revalidateTrip(ref: string) {
  revalidatePath("/admin/custom-trips");
  revalidatePath(`/admin/custom-trips/${ref}`);
  revalidatePath(`/trip/${ref}`);
}

export async function createCustomTrip(
  input: CustomTripInput,
  pdf?: { url: string; name: string } | null,
): Promise<Result<{ ref: string }>> {
  await requireAdmin();
  const parsed = TripSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  if (pdf && !r2KeyFromUrl(pdf.url)?.startsWith(DRAFT_PREFIX)) return { ok: false, error: "Unexpected PDF location" };

  // Refs are random; retry on the rare collision with the unique index.
  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = generateCustomTripRef();
    const { error } = await tripsTable().insert({
      ...toRow(parsed.data),
      ref,
      access_token: generateAccessToken(),
      ...(pdf ? { itinerary_pdf_url: pdf.url, itinerary_pdf_name: pdf.name.slice(0, 200) } : {}),
    });
    if (!error) {
      // Rule 9: every booking provisions its auth user server-side.
      await stampBookingWithUser(ref);
      revalidatePath("/admin/custom-trips");
      return { ok: true, ref };
    }
    if (error.code !== "23505") return { ok: false, error: error.message };
  }
  return { ok: false, error: "Could not create a unique reference. Try again." };
}

export async function updateCustomTrip(ref: string, input: CustomTripInput): Promise<Result> {
  await requireAdmin();
  const parsed = TripSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const before = await fetchCustomTrip(ref);
  if (!before) return { ok: false, error: "Trip not found" };

  const row = toRow(parsed.data);
  const contactChanged =
    row.contact_phone !== before.contactPhone || (row.contact_email ?? null) !== (before.contactEmail ?? null);

  const { error } = await tripsTable()
    .update({ ...row, ...(contactChanged ? { user_id: null } : {}), updated_at: new Date().toISOString() })
    .eq("ref", ref);
  if (error) return { ok: false, error: error.message };

  // New contact details belong to a (possibly different) account.
  if (contactChanged) await stampBookingWithUser(ref);
  revalidateTrip(ref);
  return { ok: true };
}

export async function setCustomTripStatus(ref: string, status: CustomTripStatus): Promise<Result> {
  await requireAdmin();
  if (!CUSTOM_TRIP_STATUSES.includes(status)) return { ok: false, error: "Invalid status" };
  const { error } = await tripsTable().update({ status, updated_at: new Date().toISOString() }).eq("ref", ref);
  if (error) return { ok: false, error: error.message };
  revalidateTrip(ref);
  return { ok: true };
}

const RescheduleSchema = z
  .object({ startDate: isoDate, endDate: isoDate, note: z.string().trim().max(300).nullable() })
  .refine((r) => r.endDate >= r.startDate, { message: "End date is before the start date", path: ["endDate"] });

// Moves the trip to new dates and keeps the dates it moved from, so the
// client page can say "Rescheduled from ...".
export async function rescheduleCustomTrip(ref: string, input: z.input<typeof RescheduleSchema>): Promise<Result> {
  await requireAdmin();
  const parsed = RescheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const trip = await fetchCustomTrip(ref);
  if (!trip) return { ok: false, error: "Trip not found" };
  if (trip.status === "cancelled") return { ok: false, error: "Set the status back from Cancelled before rescheduling" };
  const { startDate, endDate, note } = parsed.data;
  if (startDate === trip.startDate && endDate === (trip.endDate ?? trip.startDate)) {
    return { ok: false, error: "Those are already the trip dates" };
  }

  const { error } = await tripsTable()
    .update({
      start_date: startDate,
      end_date: endDate,
      rescheduled_at: new Date().toISOString(),
      rescheduled_from_start: trip.startDate,
      rescheduled_from_end: trip.endDate,
      reschedule_note: note || null,
      updated_at: new Date().toISOString(),
    })
    .eq("ref", ref);
  if (error) return { ok: false, error: error.message };
  revalidateTrip(ref);
  return { ok: true };
}

export async function regenerateCustomTripLink(ref: string): Promise<Result> {
  await requireAdmin();
  const { error } = await tripsTable()
    .update({ access_token: generateAccessToken(), updated_at: new Date().toISOString() })
    .eq("ref", ref);
  if (error) return { ok: false, error: error.message };
  revalidateTrip(ref);
  return { ok: true };
}

const PaymentSchema = z.object({
  amount: z.number().int("Use whole rupees").positive("Amount must be more than 0"),
  method: z.enum(MANUAL_PAYMENT_METHODS as [string, ...string[]]),
  paidOn: isoDate,
  reference: z.string().trim().max(120).nullable(),
  note: z.string().trim().max(500).nullable(),
  emailReceipt: z.boolean(),
});

export async function recordCustomTripPayment(ref: string, input: z.input<typeof PaymentSchema>): Promise<Result> {
  const admin = await requireAdmin();
  const parsed = PaymentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const trip = await fetchCustomTrip(ref);
  if (!trip) return { ok: false, error: "Trip not found" };

  const p = parsed.data;
  const { data, error } = await tripPaymentsTable()
    .insert({
      trip_ref: ref,
      amount: p.amount,
      method: p.method,
      paid_on: p.paidOn,
      reference: p.reference || null,
      note: p.note || null,
      recorded_by: admin.userId,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };

  if (p.emailReceipt) {
    const paymentId = (data as { id: string }).id;
    after(async () => {
      try { await sendCustomTripReceipt(ref, paymentId); }
      catch (err) { console.error(`[custom-trips] receipt failed for ${ref}:`, err); }
    });
  }
  revalidateTrip(ref);
  return { ok: true };
}

export async function deleteCustomTripPayment(ref: string, paymentId: string): Promise<Result> {
  await requireAdmin();
  const { error } = await tripPaymentsTable().delete().eq("id", paymentId).eq("trip_ref", ref);
  if (error) return { ok: false, error: error.message };
  revalidateTrip(ref);
  return { ok: true };
}

const MAX_PDF_BYTES = 100 * 1024 * 1024;

// Step 1 of the PDF upload: hand the browser a short-lived URL to PUT the
// file straight into R2. The key has a random part so the public URL can't
// be guessed from the trip ref.
export async function getItineraryUploadUrl(
  ref: string,
  size: number,
): Promise<Result<{ uploadUrl: string; publicUrl: string }>> {
  await requireAdmin();
  if (!(size > 0) || size > MAX_PDF_BYTES) return { ok: false, error: "PDF must be under 100 MB" };
  if (!(await fetchCustomTrip(ref))) return { ok: false, error: "Trip not found" };
  const key = `custom-trips/${ref}/itinerary-${generateAccessToken()}.pdf`;
  const res = await presignR2Put(key);
  if (!res.ok || !res.uploadUrl || !res.publicUrl) return { ok: false, error: res.error ?? "Could not prepare upload" };
  return { ok: true, uploadUrl: res.uploadUrl, publicUrl: res.publicUrl };
}

// A PDF picked on the New trip form, before the trip (and its ref) exists.
// It stays under drafts/ and is attached by createCustomTrip.
const DRAFT_PREFIX = "custom-trips/drafts/";

export async function getDraftItineraryUploadUrl(size: number): Promise<Result<{ uploadUrl: string; publicUrl: string }>> {
  await requireAdmin();
  if (!(size > 0) || size > MAX_PDF_BYTES) return { ok: false, error: "PDF must be under 100 MB" };
  const res = await presignR2Put(`${DRAFT_PREFIX}itinerary-${generateAccessToken()}.pdf`);
  if (!res.ok || !res.uploadUrl || !res.publicUrl) return { ok: false, error: res.error ?? "Could not prepare upload" };
  return { ok: true, uploadUrl: res.uploadUrl, publicUrl: res.publicUrl };
}

// Step 2: once the PUT succeeded, attach the file and drop the old one.
export async function attachItineraryPdf(ref: string, publicUrl: string, fileName: string): Promise<Result> {
  await requireAdmin();
  const key = r2KeyFromUrl(publicUrl);
  if (!key || !key.startsWith(`custom-trips/${ref}/`)) return { ok: false, error: "Unexpected file location" };
  const trip = await fetchCustomTrip(ref);
  if (!trip) return { ok: false, error: "Trip not found" };

  const { error } = await tripsTable()
    .update({ itinerary_pdf_url: publicUrl, itinerary_pdf_name: fileName.slice(0, 200), updated_at: new Date().toISOString() })
    .eq("ref", ref);
  if (error) return { ok: false, error: error.message };

  const oldKey = trip.itineraryPdfUrl ? r2KeyFromUrl(trip.itineraryPdfUrl) : null;
  if (oldKey && oldKey !== key) await deleteR2Object(oldKey);
  revalidateTrip(ref);
  return { ok: true };
}

export async function removeItineraryPdf(ref: string): Promise<Result> {
  await requireAdmin();
  const trip = await fetchCustomTrip(ref);
  if (!trip) return { ok: false, error: "Trip not found" };
  const { error } = await tripsTable()
    .update({ itinerary_pdf_url: null, itinerary_pdf_name: null, updated_at: new Date().toISOString() })
    .eq("ref", ref);
  if (error) return { ok: false, error: error.message };
  const key = trip.itineraryPdfUrl ? r2KeyFromUrl(trip.itineraryPdfUrl) : null;
  if (key) await deleteR2Object(key);
  revalidateTrip(ref);
  return { ok: true };
}

export async function setCustomTripDownloadMode(ref: string, mode: DownloadMode): Promise<Result> {
  await requireAdmin();
  if (!["both", "generated", "uploaded"].includes(mode)) return { ok: false, error: "Invalid option" };
  const { error } = await tripsTable().update({ download_mode: mode, updated_at: new Date().toISOString() }).eq("ref", ref);
  if (error) return { ok: false, error: error.message };
  revalidateTrip(ref);
  return { ok: true };
}

// Reads the uploaded quote PDF and returns its days and services. Nothing
// is saved here: the form fills in and admin reviews before saving.
export async function readItineraryFromPdf(ref: string): Promise<Result<ParsedQuote>> {
  await requireAdmin();
  const trip = await fetchCustomTrip(ref);
  if (!trip?.itineraryPdfUrl) return { ok: false, error: "Upload the itinerary PDF first" };
  return parsePdfAt(trip.itineraryPdfUrl, ref);
}

// Removing the PDF on the New trip form deletes the draft straight away;
// abandoned drafts are swept by /api/cron/custom-trip-drafts.
export async function deleteDraftItineraryPdf(url: string): Promise<Result> {
  await requireAdmin();
  const key = r2KeyFromUrl(url);
  if (!key?.startsWith(DRAFT_PREFIX)) return { ok: false, error: "Unexpected PDF location" };
  const res = await deleteR2Object(key);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Delete failed" };
}

// Same as above for a draft PDF on the New trip form.
export async function readItineraryFromDraftPdf(url: string): Promise<Result<ParsedQuote>> {
  await requireAdmin();
  if (!r2KeyFromUrl(url)?.startsWith(DRAFT_PREFIX)) return { ok: false, error: "Unexpected PDF location" };
  return parsePdfAt(url, "draft");
}

async function parsePdfAt(url: string, label: string): Promise<Result<ParsedQuote>> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return { ok: false, error: `Could not open the PDF (HTTP ${res.status})` };
    const parsed = await parseQuotePdf(new Uint8Array(await res.arrayBuffer()));
    if (parsed.itinerary.length === 0 && parsed.inclusions.length === 0 && parsed.exclusions.length === 0) {
      return { ok: false, error: "No itinerary text found. The PDF may be images only." };
    }
    return { ok: true, ...parsed };
  } catch (err) {
    console.error(`[custom-trips] PDF read failed for ${label}:`, err);
    return { ok: false, error: "Could not read this PDF" };
  }
}

// Only trips with no money against them can be deleted; anything paid gets
// cancelled instead so the payment history survives.
export async function deleteCustomTrip(ref: string): Promise<Result> {
  await requireAdmin();
  const trip = await fetchCustomTrip(ref);
  if (!trip) return { ok: false, error: "Trip not found" };
  if (trip.amountPaid > 0) return { ok: false, error: "This trip has payments. Cancel it instead of deleting." };
  const { error } = await tripsTable().delete().eq("ref", ref);
  if (error) return { ok: false, error: error.message };
  const key = trip.itineraryPdfUrl ? r2KeyFromUrl(trip.itineraryPdfUrl) : null;
  if (key) await deleteR2Object(key);
  revalidatePath("/admin/custom-trips");
  return { ok: true };
}
