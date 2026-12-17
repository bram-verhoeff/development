import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";

import { ReviewList } from "@/components/review/ReviewList";
import { Logo } from "@/components/ui/Logo";
import { ApiError, publicApiFetch } from "@/lib/api";
import type { Review } from "@/lib/types";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("review");
  // De link is geheim: niet in zoekmachines en niet meesturen naar andere sites
  return { title: t("metaTitle"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

// Openbare pagina waar een klant posts beoordeelt, zonder account
export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("review");
  const format = await getFormatter();

  let review: Review | null = null;
  try {
    review = await publicApiFetch<Review>(`/review/${encodeURIComponent(token)}`);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
  }

  if (!review) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <Logo />
        <h1 className="mt-8 text-2xl font-bold">{t("gone.title")}</h1>
        <p className="mt-2 text-muted">{t("gone.body")}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-8 sm:py-12">
      {review.logo_url && (
        // eslint-disable-next-line @next/next/no-img-element -- logo uit Supabase Storage
        <img src={review.logo_url} alt="" className="mb-5 h-14 w-14 rounded-xl border border-line bg-white object-contain" />
      )}
      <h1 className="text-3xl font-extrabold">{t("title", { brand: review.brand_name })}</h1>
      <p className="mt-2 text-muted">{t("intro")}</p>
      <ReviewList token={token} brandName={review.brand_name} initial={review.posts} />
      <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-sm text-muted">
        <span>{t("validUntil", { date: format.dateTime(new Date(review.expires_at), { dateStyle: "long" }) })}</span>
        <Logo />
      </footer>
    </main>
  );
}
