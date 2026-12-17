"use client";

import { CheckCheck, LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";

import { approvePosts } from "@/app/(app)/posts/actions";
import { buttonClass } from "@/components/ui/styles";
import { useToast } from "@/components/ui/Toast";

// Alle getoonde concepten in één keer goedkeuren, bijvoorbeeld een weekplan
export function ApproveAllButton({ postIds }: { postIds: number[] }) {
  const t = useTranslations("posts");
  const tErrors = useTranslations("errors");
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const count = postIds.length;

  const approve = () => {
    if (!confirm(t("approveAllConfirm", { count }))) return;
    startTransition(async () => {
      const result = await approvePosts(postIds);
      if (result.error) toast(tErrors.has(result.error) ? tErrors(result.error) : tErrors("unknown_error"), "error");
      else toast(t("toast.bulkApproved", { count }));
    });
  };

  return (
    <button type="button" disabled={pending} onClick={approve} className={buttonClass.success}>
      {pending ? <LoaderCircle size={16} className="animate-spin" /> : <CheckCheck size={16} />} {t("approveAll", { count })}
    </button>
  );
}
