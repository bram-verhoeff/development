"use client";

import { Globe, LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { suggestBrand } from "@/app/(app)/brands/actions";
import { Alert } from "@/components/ui/Alert";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { useToast } from "@/components/ui/Toast";

// Staat in het merkformulier: leest de website en vult alleen de velden in die nog leeg zijn
export function WebsiteSuggest() {
  const t = useTranslations("brands.suggest");
  const tErrors = useTranslations("errors");
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  const run = () => {
    const input = inputRef.current!;
    const typed = input.value.trim();
    if (!typed) return input.focus();
    const url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
    startTransition(async () => {
      const result = await suggestBrand(url);
      setError(result.error);
      if (!result.suggestion) return;
      const { name, target_audience, tone_of_voice, usps } = result.suggestion;
      const values = { name, website_url: url, target_audience, tone_of_voice, usps: usps.join("\n") };
      for (const [key, value] of Object.entries(values)) {
        const field = input.form?.elements.namedItem(key);
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && !field.value.trim()) field.value = value;
      }
      toast(t("done"), "magic");
    });
  };

  return (
    <section className={`${cardClass} border-accent/40 p-5 sm:p-6`}>
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Globe size={18} className="text-accent" /> {t("title")}
      </h2>
      <p className="mt-1 text-sm text-muted">{t("body")}</p>
      {error && (
        <div className="mt-3">
          <Alert tone="error">{tErrors.has(error) ? tErrors(error) : tErrors("unknown_error")}</Alert>
        </div>
      )}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          ref={inputRef}
          type="text"
          inputMode="url"
          aria-label={t("title")}
          placeholder="www.voorbeeld.nl"
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault(); // niet het hele merkformulier versturen
            if (!pending) run();
          }}
          className={`${inputClass} mt-0`}
        />
        <button type="button" disabled={pending} onClick={run} className={buttonClass.primary}>
          {pending && <LoaderCircle size={16} className="animate-spin" />} {pending ? t("busy") : t("button")}
        </button>
      </div>
    </section>
  );
}
