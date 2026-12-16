import Link from "next/link";
import { CustomTripForm } from "@/components/admin/custom-trips/CustomTripForm";

export const dynamic = "force-dynamic";

export default function NewCustomTripPage() {
  return (
    <div className="p-6 sm:p-8 max-w-[760px] space-y-6">
      <div>
        <Link href="/admin/custom-trips" className="text-[13px] text-[var(--text-tertiary)]">
          ← All custom trips
        </Link>
        <h1 className="mt-2 text-[24px] font-bold text-[var(--text-primary)]">New custom trip</h1>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          For a quote the client has confirmed. After saving you can upload the itinerary PDF, record payments and send the client their link.
        </p>
      </div>
      <CustomTripForm />
    </div>
  );
}
