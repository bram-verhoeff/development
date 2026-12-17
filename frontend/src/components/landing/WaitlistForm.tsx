"use client";

import { CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { joinWaitlist } from "@/app/welcome/actions";
import { SubmitButton } from "@/components/ui/SubmitButton";

const ROLES = ["freelancer", "bureau", "ondernemer", "anders"] as const;
const field = "w-full rounded-lg border border-white/20 bg-white/10 px-3 py-2.5 text-white outline-none placeholder:text-white/50 focus:border-white/60 focus:ring-4 focus:ring-white/15";

// Toegang aanvragen; staat op het donkere blok onderaan de landingspagina
export function WaitlistForm() {
  const t = useTranslations("landing.waitlist");
  const tErrors = useTranslations("errors");
  const tAuth = useTranslations("auth.errors");
  const [state, action] = useActionState(joinWaitlist, {});

  if (state.done) {
    return (
      <p role="status" className="mx-auto mt-8 flex max-w-md items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-4 font-semibold">
        <CircleCheck size={20} className="shrink-0 text-emerald-400" /> {t("done")}
      </p>
    );
  }

  const error = state.error && (tErrors.has(state.error) ? tErrors(state.error) : tAuth.has(state.error) ? tAuth(state.error) : tErrors("unknown_error"));

  return (
    <form action={action} className="mx-auto mt-8 max-w-xl text-left">
      <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
        <label>
          <span className="mb-1 block text-sm font-medium text-white/80">{t("email")}</span>
          <input name="email" type="email" autoComplete="email" required maxLength={320} className={field} />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium text-white/80">{t("role")}</span>
          <select name="role" defaultValue="freelancer" className={`${field} [&>option]:text-black`}>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {t(`roles.${role}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-950/70 px-3 py-2 text-sm text-rose-100">
          {error}
        </p>
      )}
      <div className="mt-4">
        <SubmitButton pendingLabel={t("busy")} variant="gradient">
          {t("submit")}
        </SubmitButton>
      </div>
      <p className="mt-3 text-center text-sm text-white/60">{t("privacy")}</p>
    </form>
  );
}
