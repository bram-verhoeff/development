"use client";

import { CalendarClock, Check, LoaderCircle, MessageSquare } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { decide } from "@/app/review/[token]/actions";
import { PlatformBadge } from "@/components/ui/Badges";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { useToast } from "@/components/ui/Toast";
import type { ReviewPost } from "@/lib/types";
import { useDateFormat } from "@/lib/useDateFormat";

// Posts onder elkaar, met voortgang; gemaakt voor op de telefoon
export function ReviewList({ token, brandName, initial }: { token: string; brandName: string; initial: ReviewPost[] }) {
  const t = useTranslations("review");
  const done = initial.filter((p) => p.state !== "open").length;

  if (initial.length === 0) return <p className={`${cardClass} mt-8 p-5 text-muted`}>{t("empty")}</p>;

  return (
    <>
      <p role="status" className="mt-6 text-sm font-semibold">
        {done === initial.length ? t("done") : t("progress", { done, total: initial.length })}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div className="bg-brand-gradient h-full rounded-full transition-[width]" style={{ width: `${(done / initial.length) * 100}%` }} />
      </div>
      <div className="mt-6 space-y-6">
        {initial.map((post) => (
          <ReviewCard key={post.id} token={token} brandName={brandName} post={post} />
        ))}
      </div>
    </>
  );
}

function ReviewCard({ token, brandName, post }: { token: string; brandName: string; post: ReviewPost }) {
  const t = useTranslations("review");
  const tErrors = useTranslations("errors");
  const format = useDateFormat();
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState("");

  const send = (decision: "approved" | "changes") =>
    startTransition(async () => {
      const result = await decide(token, post.id, decision, post.revision, decision === "changes" ? comment : "");
      if (result.error) toast(tErrors.has(result.error) ? tErrors(result.error) : tErrors("unknown_error"), "error");
      else {
        setAsking(false);
        setComment("");
      }
      // Ook na een fout: de post kan intussen gewijzigd of al goedgekeurd zijn
      startTransition(() => router.refresh());
    });

  return (
    <article className={`${cardClass} overflow-hidden`}>
      <header className="flex items-center gap-3 p-4">
        <span className="min-w-0 flex-1 truncate font-semibold">{brandName}</span>
        <PlatformBadge platform={post.platform} />
      </header>
      {post.media_url &&
        (post.media_kind === "video" ? (
          <video src={post.media_url} controls playsInline className="w-full bg-black" style={{ aspectRatio: post.media_ratio?.replace(":", " / ") }} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- beeld uit Supabase Storage
          <img src={post.media_url} alt={t("altMedia")} className="w-full object-cover" style={{ aspectRatio: post.media_ratio?.replace(":", " / ") }} />
        ))}
      <div className="space-y-3 p-4 leading-relaxed">
        <p className="font-semibold whitespace-pre-line">{post.hook}</p>
        <p className="whitespace-pre-line">{post.body}</p>
        {post.hashtags.length > 0 && <p className="font-medium text-accent">{post.hashtags.join(" ")}</p>}
        {post.scheduled_at && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <CalendarClock size={16} />
            {t("planned", { date: format.dateTime(new Date(post.scheduled_at), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) })}
          </p>
        )}
      </div>

      <footer className="border-t border-line p-4">
        {post.state === "approved" ? (
          <p className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-400">
            <Check size={18} /> {t("approved")}
          </p>
        ) : asking ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send("changes");
            }}
          >
            <label className="block text-sm font-medium">
              {t("comment")}
              <textarea autoFocus required rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} className={`${inputClass} text-base`} />
            </label>
            <div className="mt-3 flex gap-2">
              <button type="submit" disabled={pending || !comment.trim()} className={`${buttonClass.primary} flex-1 py-3`}>
                {pending && <LoaderCircle size={16} className="animate-spin" />} {pending ? t("busy") : t("send")}
              </button>
              <button type="button" onClick={() => setAsking(false)} className={`${buttonClass.secondary} py-3`}>
                {t("cancel")}
              </button>
            </div>
          </form>
        ) : (
          <>
            {post.state === "changes" && (
              <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <strong>{t("changes")}:</strong> {post.comment}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={pending} onClick={() => send("approved")} className={`${buttonClass.success} flex-1 py-3`}>
                {pending ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />} {t("approve")}
              </button>
              <button type="button" disabled={pending} onClick={() => setAsking(true)} className={`${buttonClass.secondary} flex-1 py-3`}>
                <MessageSquare size={16} /> {t("change")}
              </button>
            </div>
          </>
        )}
      </footer>
    </article>
  );
}
