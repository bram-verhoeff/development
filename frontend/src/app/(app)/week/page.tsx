import { Building2, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { buttonClass } from "@/components/ui/styles";
import { WeekForm } from "@/components/week/WeekForm";
import { apiFetch } from "@/lib/api";
import { upcomingMondays } from "@/lib/time";
import type { Brand } from "@/lib/types";

// De AI kan er even over doen; geef de server action op deze pagina ruim de tijd (seconden)
export const maxDuration = 300;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("week") };
}

export default async function WeekPage() {
  const t = await getTranslations("week");
  const tGenerate = await getTranslations("generate.noBrands");
  const brands = await apiFetch<Brand[]>("/brands");

  return (
    <div>
      <PageHeader title={t("title")} description={t("description")} />
      {brands.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={tGenerate("title")}
          body={tGenerate("body")}
          action={
            <Link href="/brands/new" className={buttonClass.gradient}>
              <Plus size={16} /> {tGenerate("action")}
            </Link>
          }
        />
      ) : (
        <WeekForm brands={brands} weeks={upcomingMondays(4)} />
      )}
    </div>
  );
}
