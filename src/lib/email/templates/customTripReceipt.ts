export interface CustomTripReceiptParams {
  tripRef: string;
  tripTitle: string;
  tripDates: string | null;
  contactName: string;
  amount: number;
  methodLabel: string;
  paidOn: string;
  totalAmount: number;
  amountPaid: number;
  viewUrl: string;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function pkr(n: number): string {
  return `PKR ${n.toLocaleString()}`;
}

function headline(p: CustomTripReceiptParams): { title: string; body: string } {
  const balance = p.totalAmount - p.amountPaid;
  if (balance <= 0) {
    return { title: "Trip fully paid", body: "Thank you. Your trip is fully paid and confirmed. We look forward to hosting you." };
  }
  return {
    title: "Payment received",
    body: `Thank you. Your trip is confirmed. The remaining balance of ${pkr(balance)} can be paid any time before departure.`,
  };
}

export function customTripReceiptSubject(p: CustomTripReceiptParams): string {
  return `Payment received for ${p.tripTitle} (${p.tripRef})`;
}

export function customTripReceiptHtml(p: CustomTripReceiptParams): string {
  const h = headline(p);
  const balance = Math.max(0, p.totalAmount - p.amountPaid);
  const whatsappUrl = `https://wa.me/923216650670?text=${encodeURIComponent(`Hi, I have a question about my trip ${p.tripRef}`)}`;
  const row = (label: string, value: string, strong = false, color = "#151515") => `
              <tr>
                <td style="padding:8px 0;color:#8A8A8A;font-size:13px;width:150px">${label}</td>
                <td style="padding:8px 0;color:${color};font-size:13px;font-weight:${strong ? 700 : 600}">${value}</td>
              </tr>`;

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F6F5F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F6F5F2;padding:40px 16px">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%">
        <tr><td style="background:#12302A;padding:28px 32px;border-radius:12px 12px 0 0;text-align:center">
          <p style="margin:0;color:#FFFFFF;font-size:20px;font-weight:700;letter-spacing:-0.3px">Traverse Pakistan</p>
          <p style="margin:6px 0 0;color:rgba(255,255,255,0.6);font-size:13px">Pakistan's Highest-Rated Tourism Company</p>
        </td></tr>
        <tr><td style="background:#FFFFFF;padding:32px 32px 24px;border-radius:0 0 12px 12px">
          <div style="text-align:center;margin-bottom:28px">
            <div style="width:56px;height:56px;background:#E7F3EE;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;margin-bottom:16px">
              <span style="color:#1E6A52;font-size:26px">&#10003;</span>
            </div>
            <h1 style="margin:0;font-size:22px;font-weight:700;color:#151515">${h.title}</h1>
            <p style="margin:8px 0 0;font-size:14px;color:#525252">Hi ${esc(p.contactName)}. ${h.body}</p>
          </div>
          <div style="background:#F6F5F2;border-radius:10px;padding:20px 24px;margin-bottom:24px">
            <p style="margin:0 0 12px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#8A8A8A">Receipt</p>
            <table width="100%" cellpadding="0" cellspacing="0">
              ${row("Trip", esc(p.tripTitle))}
              ${p.tripDates ? row("Dates", esc(p.tripDates)) : ""}
              ${row("Reference", `<span style="font-family:monospace">${esc(p.tripRef)}</span>`, true)}
              ${row("Amount received", pkr(p.amount), true, "#1E6A52")}
              ${row("Paid via", esc(p.methodLabel))}
              ${row("Date", esc(p.paidOn))}
              ${row("Trip total", pkr(p.totalAmount))}
              ${row("Paid so far", pkr(p.amountPaid))}
              ${row("Balance due", pkr(balance), true, balance > 0 ? "#B45309" : "#1E6A52")}
            </table>
          </div>
          <div style="text-align:center;margin-bottom:24px">
            <a href="${p.viewUrl}" style="display:inline-block;background:#1E6A52;color:#FFFFFF;font-size:14px;font-weight:700;padding:14px 32px;border-radius:8px;text-decoration:none">View my trip</a>
            <p style="margin:14px 0 0;font-size:12px;color:#8A8A8A">Your itinerary, included services and payment history are all on your trip page.</p>
          </div>
          <div style="text-align:center;border-top:1px solid #E2E2E0;padding-top:20px">
            <p style="margin:0 0 10px;font-size:13px;color:#525252">Questions about your trip?</p>
            <a href="${whatsappUrl}" style="display:inline-block;background:#25D366;color:#FFFFFF;font-size:13px;font-weight:600;padding:10px 24px;border-radius:8px;text-decoration:none">Contact us on WhatsApp</a>
          </div>
        </td></tr>
        <tr><td style="padding:20px 0;text-align:center">
          <p style="margin:0;font-size:12px;color:#8A8A8A">Traverse Pakistan &middot; E-11/1, Islamabad &middot; +92-321-6650670</p>
          <p style="margin:4px 0 0;font-size:12px;color:#8A8A8A">4.9 &#9733; &middot; 1,300+ reviews &middot; TripAdvisor Travelers' Choice 2025</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function customTripReceiptText(p: CustomTripReceiptParams): string {
  const h = headline(p);
  const balance = Math.max(0, p.totalAmount - p.amountPaid);
  return `${h.title}, Traverse Pakistan

Hi ${p.contactName}. ${h.body}

Trip: ${p.tripTitle}
${p.tripDates ? `Dates: ${p.tripDates}\n` : ""}Reference: ${p.tripRef}
Amount received: ${pkr(p.amount)}
Paid via: ${p.methodLabel}
Date: ${p.paidOn}
Trip total: ${pkr(p.totalAmount)}
Paid so far: ${pkr(p.amountPaid)}
Balance due: ${pkr(balance)}

View my trip: ${p.viewUrl}

Questions? WhatsApp us at +92-321-6650670

Traverse Pakistan · E-11/1, Islamabad`;
}
