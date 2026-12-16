import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { alfaConfig } from "@/lib/alfa/config";
import { generateAlfaHash } from "@/lib/alfa/hash";
import { withAttemptSuffix } from "@/lib/alfa/txnRef";
import { paymentInitiateLimiter, checkRateLimit, clientIp } from "@/lib/ratelimit";
import { fetchCustomTrip, tripsTable } from "@/lib/custom-trips/server";
import { nextDue } from "@/lib/custom-trips/shared";

// Charges the next amount due on a custom trip: the rest of the advance
// until it is covered, then the balance. The amount always comes from the
// row, never from the client. The user was stamped when admin created the
// trip (stampBookingWithUser in the admin action), so nothing to do here.

const Schema = z.object({ ref: z.string().min(1).max(40) });

export async function POST(req: NextRequest) {
  try {
    const rlHit = await checkRateLimit(paymentInitiateLimiter, clientIp(req));
    if (rlHit) return rlHit;
    const parsed = Schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

    const trip = await fetchCustomTrip(parsed.data.ref);
    if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });
    if (trip.status === "cancelled") {
      return NextResponse.json({ error: "This trip has been cancelled. Please contact us." }, { status: 400 });
    }

    const due = nextDue(trip);
    if (!due) return NextResponse.json({ error: "This trip is already fully paid" }, { status: 400 });

    const nextAttempt = trip.paymentAttempts + 1;
    const alfaTxnRef = withAttemptSuffix(trip.ref, nextAttempt);

    const { error: bumpError } = await tripsTable()
      .update({ payment_attempts: nextAttempt, pending_charge_amount: due.amount, updated_at: new Date().toISOString() })
      .eq("ref", trip.ref);
    if (bumpError) {
      console.error("[alfa/initiate-custom-trip] bump failed:", bumpError);
      return NextResponse.json({ error: "Could not start payment. Please try again." }, { status: 500 });
    }

    const proto = req.headers.get("x-forwarded-proto") ?? "https";
    const host = req.headers.get("host") ?? "traversepakistan.com";
    const returnUrl = `${proto}://${host}/payments/return`;

    const hsParams: Record<string, string> = {
      HS_RequestHash: "",
      HS_IsRedirectionRequest: "0",
      HS_ChannelId: alfaConfig.channelId,
      HS_ReturnURL: returnUrl,
      HS_MerchantId: alfaConfig.merchantId,
      HS_StoreId: alfaConfig.storeId,
      HS_MerchantHash: alfaConfig.merchantHash,
      HS_MerchantUsername: alfaConfig.merchantUsername,
      HS_MerchantPassword: alfaConfig.merchantPassword,
      HS_TransactionReferenceNumber: alfaTxnRef,
    };
    const requestHash = generateAlfaHash(hsParams, alfaConfig.key1, alfaConfig.key2);
    const hsResponse = await fetch(alfaConfig.hsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...hsParams, HS_RequestHash: requestHash }).toString(),
    });
    const hsText = await hsResponse.text();
    let hsData: Record<string, string>;
    try { hsData = JSON.parse(hsText); }
    catch {
      console.error("[alfa/initiate-custom-trip] HS non-JSON:", hsText.slice(0, 500));
      return NextResponse.json({ error: `Handshake failed (HTTP ${hsResponse.status})` }, { status: 502 });
    }
    if (!hsData.AuthToken) {
      return NextResponse.json({ error: hsData.ErrorMessage ?? "Handshake failed" }, { status: 502 });
    }

    const ssoHashParams: Record<string, string> = {
      AuthToken: hsData.AuthToken,
      RequestHash: "",
      ChannelId: alfaConfig.channelId,
      Currency: "PKR",
      IsBIN: "0",
      ReturnURL: returnUrl,
      MerchantId: alfaConfig.merchantId,
      StoreId: alfaConfig.storeId,
      MerchantHash: alfaConfig.merchantHash,
      MerchantUsername: alfaConfig.merchantUsername,
      MerchantPassword: alfaConfig.merchantPassword,
      TransactionTypeId: "3",
      TransactionReferenceNumber: alfaTxnRef,
      TransactionAmount: due.amount.toFixed(2),
    };
    const ssoHash = generateAlfaHash(ssoHashParams, alfaConfig.key1, alfaConfig.key2);

    return NextResponse.json({
      ssoUrl: alfaConfig.ssoUrl,
      ssoParams: { ...ssoHashParams, RequestHash: ssoHash },
    });
  } catch (err) {
    console.error("[alfa/initiate-custom-trip]", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
