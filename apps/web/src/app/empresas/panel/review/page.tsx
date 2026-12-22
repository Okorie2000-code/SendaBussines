import type { Metadata } from "next";
import { Suspense } from "react";

import { PanelShell } from "@/components/business/dashboard/panel-shell";
import { ReviewQueue } from "@/components/business/dashboard/review-queue";
import { loadBusinessSession, loadReviewQueue } from "@/lib/business-dashboard";
import { requireBusinessSession } from "@/lib/session";
import { sessionSigner } from "@/lib/session-signer";
import { BUSINESS_REVIEW_PATH } from "@/lib/site";

export const metadata: Metadata = {
  title: "Review queue",
  description: "Approve or return expenses your team submitted.",
  robots: { index: false, follow: false },
};

async function ReviewContent() {
  await requireBusinessSession();
  const [session, initialData] = await Promise.all([
    loadBusinessSession(),
    loadReviewQueue({ status: "all" }).catch(() => undefined),
  ]);
  return (
    <PanelShell signer={sessionSigner(session)} active={BUSINESS_REVIEW_PATH}>
      <main id="panel" tabIndex={-1} className="px-4 py-8 outline-none sm:px-8 lg:px-10">
        <ReviewQueue initialData={initialData} />
      </main>
    </PanelShell>
  );
}

export default function ReviewPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[#f3f1ea] text-sm text-charcoal/60">
          Cargando panel…
        </div>
      }
    >
      <ReviewContent />
    </Suspense>
  );
}
