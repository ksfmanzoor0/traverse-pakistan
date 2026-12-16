import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { alfaConfig } from "@/lib/alfa/config";
import { markBooking } from "@/lib/payments/markBooking";
import { createViewCookie } from "@/lib/auth/viewCookie";
import { stripAttemptSuffix, withAttemptSuffix } from "@/lib/alfa/txnRef";

async function checkAlfaIPN(ref: string): Promise<{ status: "paid" | "failed" | "pending"; amount: number | null }> {
  try {
    const ipnUrl = `${alfaConfig.ipnBaseUrl}/${alfaConfig.merchantId}/${alfaConfig.storeId}/${ref}`;
    const res = await fetch(ipnUrl);
    const raw = await res.json();
    const data = typeof raw === "string" ? JSON.parse(raw) : raw;
    const rawAmount = data.TransactionAmount ?? data.Amount;
    const amount = rawAmount != null && !Number.isNaN(Number(rawAmount)) ? Number(rawAmount) : null;
    // TransactionStatus is Alfa's authoritative field for the outcome of the
    // charge itself. Do NOT fall back to ResponseCode === "00" — on the
    // OrderStatus API that field indicates "the API request succeeded",
    // not "the transaction was approved", so trusting it turned failed
    // sandbox payments into false positives (see TP-9FF908).
    console.log(`[checkAlfaIPN] ref=${ref} TransactionStatus=${data.TransactionStatus} ResponseCode=${data.ResponseCode} amount=${amount}`);
    if (data.TransactionStatus === "Paid") return { status: "paid", amount };
    if (data.TransactionStatus === "Failed") return { status: "failed", amount: null };
    return { status: "pending", amount: null };
  } catch (err) {
    console.error(`[checkAlfaIPN] fetch failed for ref=${ref}:`, err);
    return { status: "pending", amount: null };
  }
}

interface StatusResponse {
  bookingRef: string;
  status: "paid" | "failed" | "pending";
  amount: number;
}

function buildResponse(ref: string, amount: number, status: "paid" | "failed" | "pending"): NextResponse<StatusResponse> {
  const res = NextResponse.json({ bookingRef: ref, status, amount });
  // Grant view-tier access to whoever's polling once payment terminates
  // (paid or failed). They came through Alfa with this ref — trust them
  // enough to see + retry the booking. Manage still requires verified_via_otp.
  if (status === "paid" || status === "failed") {
    const cookie = createViewCookie(ref);
    res.cookies.set(cookie.name, cookie.value, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: cookie.maxAge,
    });
  }
  return res;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const rawRef = searchParams.get("ref");

  if (!rawRef) {
    return NextResponse.json({ error: "Missing ref" }, { status: 400 });
  }

  // Callers may hand us either the parent ref (customer opening the booking
  // page cold) or the per-attempt suffixed ref that Alfa echoed on redirect.
  // DB always keys on the parent ref; Alfa's OrderStatus keys on the exact
  // ref we sent them, which is the suffixed one.
  const parentRef = stripAttemptSuffix(rawRef);
  const suffixedFromCaller = rawRef !== parentRef ? rawRef : null;

  const supabase = getSupabaseAdmin();

  // Pick the ref Alfa knows about. If the caller passed a suffixed ref, use
  // it as-is. Otherwise construct "-<latest attempt>" from the booking row.
  async function alfaRefFor(latestAttempt: number): Promise<string> {
    if (suffixedFromCaller) return suffixedFromCaller;
    if (latestAttempt <= 0) return parentRef; // pre-attempt polling, Alfa won't find it either
    return withAttemptSuffix(parentRef, latestAttempt);
  }

  if (parentRef.startsWith("INV-")) {
    const { data, error } = await supabase
      .from("invitation_requests" as never)
      .select("ref, status, amount_pkr, payment_attempts")
      .eq("ref", parentRef)
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    const row = data as { ref: string; status: string; amount_pkr: number; payment_attempts: number };
    let status: "paid" | "failed" | "pending" =
      row.status === "paid" || row.status === "issued" ? "paid" :
      row.status === "failed" || row.status === "cancelled" ? "failed" :
      "pending";
    if (status === "pending") {
      const alfaRef = await alfaRefFor(Number(row.payment_attempts ?? 0));
      const alfa = await checkAlfaIPN(alfaRef);
      if (alfa.status === "paid") {
        await markBooking(parentRef, true, alfa.amount, "polling", alfaRef);
        status = "paid";
      } else if (alfa.status === "failed") {
        await markBooking(parentRef, false, null, "polling", alfaRef);
        status = "failed";
      }
    }
    return buildResponse(parentRef, Number(row.amount_pkr), status);
  }

  if (parentRef.startsWith("CT-")) {
    const { data, error } = await supabase
      .from("custom_trips" as never)
      .select("ref, payment_attempts, pending_charge_amount")
      .eq("ref", parentRef)
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    const row = data as { ref: string; payment_attempts: number; pending_charge_amount: number | null };
    const attempts = Number(row.payment_attempts ?? 0);
    const amount = Number(row.pending_charge_amount ?? 0);
    if (attempts <= 0) return buildResponse(parentRef, amount, "pending");

    // A trip takes several payments, so "paid" means this particular
    // attempt is already in the ledger, not that the trip is settled.
    const alfaRef = await alfaRefFor(attempts);
    const { data: recorded } = await supabase
      .from("custom_trip_payments" as never)
      .select("id")
      .eq("alfa_txn_ref", alfaRef)
      .maybeSingle();
    if (recorded) return buildResponse(parentRef, amount, "paid");

    const alfa = await checkAlfaIPN(alfaRef);
    if (alfa.status === "paid") {
      await markBooking(parentRef, true, alfa.amount, "polling", alfaRef);
      return buildResponse(parentRef, amount, "paid");
    }
    if (alfa.status === "failed") {
      await markBooking(parentRef, false, null, "polling", alfaRef);
      return buildResponse(parentRef, amount, "failed");
    }
    return buildResponse(parentRef, amount, "pending");
  }

  if (parentRef.startsWith("PKG-")) {
    const { data, error } = await supabase
      .from("package_bookings")
      .select("booking_ref, payment_status, total_amount, payment_attempts")
      .eq("booking_ref", parentRef)
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Booking not found" }, { status: 404 });

    // Same reasoning as the bookings block below: deposit_paid is a positive
    // reconciled state; don't re-poll Alfa or markBooking will double the
    // amount_paid on the next tick.
    const raw = (data.payment_status ?? "pending") as string;
    let status: "paid" | "failed" | "pending" =
      raw === "paid" || raw === "deposit_paid" ? "paid" :
      raw === "failed" ? "failed" :
      "pending";
    if (status === "pending") {
      const alfaRef = await alfaRefFor(Number(data.payment_attempts ?? 0));
      const alfa = await checkAlfaIPN(alfaRef);
      if (alfa.status === "paid") {
        await markBooking(parentRef, true, alfa.amount, "polling", alfaRef);
        status = "paid";
      } else if (alfa.status === "failed") {
        await markBooking(parentRef, false, null, "polling", alfaRef);
        status = "failed";
      }
    }
    return buildResponse(parentRef, Number(data.total_amount), status);
  }

  if (parentRef.startsWith("HTL-")) {
    const { data, error } = await supabase
      .from("hotel_bookings")
      .select("booking_ref, payment_status, total_amount, payment_attempts")
      .eq("booking_ref", parentRef)
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Booking not found" }, { status: 404 });

    let status = (data.payment_status ?? "pending") as "paid" | "failed" | "pending";
    if (status === "pending") {
      const alfaRef = await alfaRefFor(Number(data.payment_attempts ?? 0));
      const alfa = await checkAlfaIPN(alfaRef);
      if (alfa.status === "paid") {
        await markBooking(parentRef, true, alfa.amount, "polling", alfaRef);
        status = "paid";
      } else if (alfa.status === "failed") {
        await markBooking(parentRef, false, null, "polling", alfaRef);
        status = "failed";
      }
    }
    return buildResponse(parentRef, Number(data.total_amount), status);
  }

  const { data, error } = await supabase
    .from("bookings")
    .select("booking_ref, status, total_amount, payment_attempts")
    .eq("booking_ref", parentRef)
    .maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Booking not found" }, { status: 404 });

  // deposit_paid is a terminal-for-polling state: the row already reconciled
  // a positive payment (deposit lands here). Treating it as "pending" would
  // re-invoke markBooking on the next poll and additively double-count
  // amount_paid, so we surface it as "paid" and skip the Alfa recheck.
  let normalized: "paid" | "failed" | "pending" =
    data.status === "confirmed" || data.status === "deposit_paid" ? "paid" :
    data.status === "cancelled" ? "failed" :
    "pending";

  if (normalized === "pending") {
    const alfaRef = await alfaRefFor(Number(data.payment_attempts ?? 0));
    const alfa = await checkAlfaIPN(alfaRef);
    if (alfa.status === "paid") {
      await markBooking(parentRef, true, alfa.amount, "polling", alfaRef);
      normalized = "paid";
    } else if (alfa.status === "failed") {
      await markBooking(parentRef, false, null, "polling", alfaRef);
      normalized = "failed";
    }
  }

  return buildResponse(parentRef, Number(data.total_amount), normalized);
}
