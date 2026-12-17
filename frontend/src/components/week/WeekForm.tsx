"use client";

import { CalendarRange } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { createWeekPlan } from "@/app/(app)/week/actions";
import { Alert } from "@/components/ui/Alert";
import { PlatformIcon } from "@/components/ui/Badges";
import { Select, TextArea } from "@/components/ui/Field";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { cardClass } from "@/components/ui/styles";
import { PLATFORMS, type Brand, type Platform } from "@/lib/types";

// Merk, week en platforms kiezen; de rest doet PostPilot
export function WeekForm({ brands, weeks }: { brands: Pick<Brand, "id" | "name">[]; weeks: string[] }) {
  const t = useTranslations("week");
  const tPlatforms = useTranslations("platforms");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const [state, action] = useActionState(createWeekPlan, {});
  // Gecontroleerde velden, zodat de keuzes blijven staan als het schrijven mislukt
  const [brand, setBrand] = useState(String(brands[0].id));
  const [week, setWeek] = useState(weeks[0]);
  const [platforms, setPlatforms] = useState<Platform[]>(["linkedin", "instagram"]);
  const [count, setCount] = useState(3);
  const [instructions, setInstructions] = useState("");

  const toggle = (platform: Platform) =>
    setPlatforms((list) => (list.includes(platform) ? list.filter((p) => p !== platform) : [...list, platform]));

  return (
    <form action={action} className={`${cardClass} max-w-3xl space-y-6 p-5 sm:p-7`}>
      {state.error && <Alert tone="error">{tErrors.has(state.error) ? tErrors(state.error) : tErrors("unknown_error")}</Alert>}

      <div className="grid gap-5 sm:grid-cols-2">
        <Select label={t("steps.brand")} name="brand_id" value={brand} onChange={(e) => setBrand(e.target.value)}>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select label={t("steps.week")} name="week_start" value={week} onChange={(e) => setWeek(e.target.value)}>
          {weeks.map((monday) => (
            <option key={monday} value={monday}>
              {t("weekOf", { date: format.dateTime(new Date(`${monday}T12:00:00Z`), { day: "numeric", month: "long" }) })}
            </option>
          ))}
        </Select>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">{t("steps.platforms")}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {PLATFORMS.map((platform) => {
            const active = platforms.includes(platform);
            return (
              <label
                key={platform}
                className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors has-focus-visible:ring-4 has-focus-visible:ring-accent/25 ${
                  active ? "border-accent bg-accent-soft/60" : "border-line bg-surface text-muted hover:border-accent/40"
                }`}
              >
                <input type="checkbox" name="platforms" value={platform} checked={active} onChange={() => toggle(platform)} className="sr-only" />
                <PlatformIcon platform={platform} size={22} /> {tPlatforms(platform)}
              </label>
            );
          })}
        </div>
      </fieldset>

      <label className="block">
        <span className="flex justify-between text-sm font-medium">
          {t("count")}: {count}
          <span className="font-normal text-muted">{t("total", { count: count * platforms.length })}</span>
        </span>
        <input
          type="range"
          name="posts_per_platform"
          min={1}
          max={5}
          value={count}
          onChange={(e) => setCount(Number(e.target.value))}
          className="mt-2 w-full accent-[var(--accent)]"
        />
      </label>

      <TextArea
        label={t("instructions")}
        name="instructions"
        maxLength={2000}
        placeholder={t("instructionsPlaceholder")}
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
      />

      <div>
        <SubmitButton pendingLabel={t("busy")} variant="gradient">
          <CalendarRange size={16} /> {t("submit")}
        </SubmitButton>
        <p className="mt-2 text-center text-sm text-muted">{t("hint")}</p>
      </div>
    </form>
  );
}
