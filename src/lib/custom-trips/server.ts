import "server-only";
import { randomBytes, randomInt, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { getSupabaseAdmin, getSupabaseServer } from "@/lib/supabase/server";
import { verifyViewCookie, viewCookieName } from "@/lib/auth/viewCookie";
import { SITE_URL } from "@/lib/seo/site";
import {
  CUSTOM_TRIP_PREFIX,
  tripPath,
  type CustomTrip,
  type CustomTripPayment,
  type CustomTripStatus,
  type DownloadMode,
  type ItineraryDay,
  type PaymentMethod,
} from "./shared";

// custom_trips is not in the generated Supabase types yet.
/* eslint-disable @typescript-eslint/no-explicit-any */
export function tripsTable(): any {
  return (getSupabaseAdmin() as any).from("custom_trips");
}
export function tripPaymentsTable(): any {
  return (getSupabaseAdmin() as any).from("custom_trip_payments");
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export const TRIP_COLUMNS =
  "ref, access_token, user_id, title, start_date, end_date, travellers, contact_name, contact_email, contact_phone, total_amount, advance_amount, amount_paid, status, inclusions, exclusions, itinerary, itinerary_pdf_url, itinerary_pdf_name, notes, payment_attempts, created_at, rescheduled_at, rescheduled_from_start, rescheduled_from_end, reschedule_note, download_mode";

function normalizeItinerary(raw: unknown): ItineraryDay[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((d) => ({
      title: String((d as ItineraryDay)?.title ?? ""),
      items: Array.isArray((d as ItineraryDay)?.items) ? (d as ItineraryDay).items.map(String) : [],
    }))
    .filter((d) => d.title || d.items.length > 0);
}

export function normalizeTrip(row: Record<string, unknown>): CustomTrip {
  return {
    ref: String(row.ref),
    accessToken: String(row.access_token),
    userId: (row.user_id as string | null) ?? null,
    title: String(row.title),
    startDate: (row.start_date as string | null) ?? null,
    endDate: (row.end_date as string | null) ?? null,
    travellers: row.travellers == null ? null : Number(row.travellers),
    contactName: String(row.contact_name),
    contactEmail: (row.contact_email as string | null) || null,
    contactPhone: String(row.contact_phone),
    totalAmount: Number(row.total_amount),
    advanceAmount: Number(row.advance_amount ?? 0),
    amountPaid: Number(row.amount_paid ?? 0),
    status: (row.status as CustomTripStatus) ?? "active",
    inclusions: (row.inclusions as string[] | null) ?? [],
    exclusions: (row.exclusions as string[] | null) ?? [],
    itinerary: normalizeItinerary(row.itinerary),
    itineraryPdfUrl: (row.itinerary_pdf_url as string | null) ?? null,
    itineraryPdfName: (row.itinerary_pdf_name as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    rescheduledAt: (row.rescheduled_at as string | null) ?? null,
    rescheduledFromStart: (row.rescheduled_from_start as string | null) ?? null,
    rescheduledFromEnd: (row.rescheduled_from_end as string | null) ?? null,
    rescheduleNote: (row.reschedule_note as string | null) ?? null,
    downloadMode: (row.download_mode as DownloadMode | null) ?? "both",
    paymentAttempts: Number(row.payment_attempts ?? 0),
    createdAt: String(row.created_at),
  };
}

export async function fetchCustomTrip(ref: string): Promise<CustomTrip | null> {
  if (!ref.startsWith(CUSTOM_TRIP_PREFIX)) return null;
  const { data } = await tripsTable().select(TRIP_COLUMNS).eq("ref", ref).maybeSingle();
  return data ? normalizeTrip(data) : null;
}

export async function fetchCustomTripPayments(ref: string): Promise<CustomTripPayment[]> {
  const { data } = await tripPaymentsTable()
    .select("id, amount, method, paid_on, reference, note, created_at")
    .eq("trip_ref", ref)
    .order("paid_on", { ascending: true })
    .order("created_at", { ascending: true });
  return ((data as Array<Record<string, unknown>> | null) ?? []).map((r) => ({
    id: String(r.id),
    amount: Number(r.amount),
    method: r.method as PaymentMethod,
    paidOn: String(r.paid_on),
    reference: (r.reference as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    createdAt: String(r.created_at),
  }));
}

// No 0/O/1/I so refs read cleanly over the phone. The first character is
// always a letter: an all-digit code would be eaten by stripAttemptSuffix.
const REF_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const REF_CHARS = `${REF_LETTERS}23456789`;

export function generateCustomTripRef(): string {
  let code = REF_LETTERS[randomInt(REF_LETTERS.length)];
  for (let i = 0; i < 5; i++) code += REF_CHARS[randomInt(REF_CHARS.length)];
  return `${CUSTOM_TRIP_PREFIX}${code}`;
}

export function generateAccessToken(): string {
  return randomBytes(18).toString("base64url");
}

export function clientTripUrl(trip: Pick<CustomTrip, "ref" | "accessToken">): string {
  return `${SITE_URL}${tripPath(trip.ref, trip.accessToken)}`;
}

function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// The client sees the trip when they hold the link secret, a view cookie
// (set after an Alfa return or Find my booking), or own it while signed in.
export async function canViewCustomTrip(trip: CustomTrip, token: string | undefined): Promise<boolean> {
  if (tokenMatches(token, trip.accessToken)) return true;

  const cookieStore = await cookies();
  if (verifyViewCookie(cookieStore.get(viewCookieName(trip.ref))?.value, trip.ref)) return true;

  if (trip.userId) {
    const supabase = await getSupabaseServer();
    const { data } = await supabase.auth.getUser();
    if (data?.user?.id === trip.userId) return true;
  }
  return false;
}
