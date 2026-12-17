"use client";

import { Copy, Link2, LoaderCircle, MessageSquareCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { createApprovalLink, revokeApprovalLink } from "@/app/(app)/brands/[id]/approval/actions";
import { PlatformIcon } from "@/components/ui/Badges";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { useToast } from "@/components/ui/Toast";
import type { ApprovalLink, Post } from "@/lib/types";
import { useDateFormat } from "@/lib/useDateFormat";

// Concepten kiezen, er een link voor de klant van maken, en lopende links volgen
export function ApprovalManager({ brandId, posts, links }: { brandId: number; posts: Post[]; links: ApprovalLink[] }) {
  const t = useTranslations("approval");
  const tErrors = useTranslations("errors");
  const format = useDateFormat();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<number[]>([]);
  const [created, setCreated] = useState<{ url: string; expires: string }>();

  // Alleen wat nog in de lijst staat telt mee; een post kan intussen goedgekeurd zijn
  const selected = posts.filter((p) => chosen.includes(p.id)).map((p) => p.id);
  const showError = (code: string) => toast(tErrors.has(code) ? tErrors(code) : tErrors("unknown_error"), "error");
  const date = (iso: string) => format.dateTime(new Date(iso), { day: "numeric", month: "long" });
  const toggle = (id: number) => setChosen((list) => (list.includes(id) ? list.filter((i) => i !== id) : [...list, id]));

  const create = () =>
    startTransition(async () => {
      const { error, link } = await createApprovalLink(brandId, selected);
      if (error || !link) return showError(error ?? "unknown_error");
      setCreated({ url: `${window.location.origin}/review/${link.token}`, expires: link.expires_at });
      setChosen([]);
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created!.url);
      toast(t("copied"));
    } catch {
      showError("unknown_error"); // geen toegang tot het klembord; de link staat in het veld om zelf te kopiëren
    }
  };

  const revoke = (id: number) => {
    if (!confirm(t("revokeConfirm"))) return;
    startTransition(async () => {
      const { error } = await revokeApprovalLink(brandId, id);
      if (error) showError(error);
      else toast(t("revoked"), "magic");
    });
  };

  return (
    <div className="max-w-3xl space-y-6">
      {created && (
        <section role="status" className={`${cardClass} border-accent p-5`}>
          <h2 className="text-lg font-semibold">{t("ready")}</h2>
          <p className="mt-1 text-sm text-muted">{t("readyHint", { date: date(created.expires) })}</p>
          <div className="mt-3 flex gap-2">
            <input readOnly value={created.url} aria-label={t("ready")} onFocus={(e) => e.target.select()} className={`${inputClass} mt-0 font-mono`} />
            <button type="button" onClick={copy} className={buttonClass.primary}>
              <Copy size={16} /> {t("copy")}
            </button>
          </div>
        </section>
      )}

      {posts.length === 0 ? (
        <EmptyState icon={MessageSquareCheck} title={t("empty.title")} body={t("empty.body")} />
      ) : (
        <section className={`${cardClass} p-5`}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{t("choose")}</h2>
            <button
              type="button"
              onClick={() => setChosen(selected.length === posts.length ? [] : posts.map((p) => p.id))}
              className="text-sm font-medium text-accent hover:underline"
            >
              {selected.length === posts.length ? t("selectNone") : t("selectAll")}
            </button>
          </div>
          <ul className="mt-3 divide-y divide-line">
            {posts.map((post) => (
              <li key={post.id}>
                <label className="flex cursor-pointer items-center gap-3 py-3">
                  <input type="checkbox" checked={chosen.includes(post.id)} onChange={() => toggle(post.id)} className="h-4 w-4 accent-[var(--accent)]" />
                  <PlatformIcon platform={post.platform} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{post.hook}</span>
                    <span className="block truncate text-sm text-muted">{post.body}</span>
                  </span>
                  {post.scheduled_at && (
                    <span className="shrink-0 text-xs text-muted">
                      {format.dateTime(new Date(post.scheduled_at), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>
          {posts.some((p) => p.scheduled_at && selected.includes(p.id)) && <p className="mt-2 text-sm text-muted">{t("autoWarning")}</p>}
          <button type="button" disabled={pending || selected.length === 0} onClick={create} className={`${buttonClass.gradient} mt-4`}>
            {pending ? <LoaderCircle size={16} className="animate-spin" /> : <Link2 size={16} />} {t("create", { count: selected.length })}
          </button>
        </section>
      )}

      {links.length > 0 && (
        <section className={`${cardClass} p-5`}>
          <h2 className="text-lg font-semibold">{t("links")}</h2>
          <ul className="mt-3 divide-y divide-line">
            {links.map((link) => (
              <li key={link.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">
                    {t("progress", { approved: link.approved, total: link.total })}
                    {link.changes > 0 && <span className="text-amber-700 dark:text-amber-400"> · {t("changes", { count: link.changes })}</span>}
                  </p>
                  <p className="text-sm text-muted">{t("linkMeta", { created: date(link.created_at), expires: date(link.expires_at) })}</p>
                </div>
                <button type="button" disabled={pending} onClick={() => revoke(link.id)} className={buttonClass.danger}>
                  {t("revoke")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
