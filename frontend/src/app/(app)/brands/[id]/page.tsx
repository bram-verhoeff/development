import { MessageSquareCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { BrandForm } from "@/components/brands/BrandForm";
import { BrandLogo } from "@/components/brands/BrandLogo";
import { ConnectionsPanel } from "@/components/brands/ConnectionsPanel";
import { DeleteBrandButton } from "@/components/brands/DeleteBrandButton";
import { buttonClass } from "@/components/ui/styles";
import { ApiError, apiFetch } from "@/lib/api";
import type { Brand, ConnectionsData } from "@/lib/types";

export default async function EditBrandPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ logoError?: string; connected?: string; connectError?: string; wizard?: string; platform?: string }>;
}) {
  const [{ id }, { logoError, connected, connectError, wizard, platform }] = await Promise.all([params, searchParams]);
  const t = await getTranslations("brands");
  const tApproval = await getTranslations("approval");

  let brand: Brand;
  let connections: ConnectionsData;
  try {
    [brand, connections] = await Promise.all([
      apiFetch<Brand>(`/brands/${Number(id)}`),
      apiFetch<ConnectionsData>(`/brands/${Number(id)}/connections`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422)) notFound();
    throw e;
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <BrandLogo brand={brand} size={56} />
          <h1 className="truncate text-2xl font-bold sm:text-3xl">{brand.name}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/generate?brand=${brand.id}`} className={buttonClass.gradient}>
            <Sparkles size={16} /> {t("generateFor")}
          </Link>
          <Link href={`/brands/${brand.id}/approval`} className={buttonClass.secondary}>
            <MessageSquareCheck size={16} /> {tApproval("button")}
          </Link>
          <DeleteBrandButton brandId={brand.id} brandName={brand.name} />
        </div>
      </div>
      <ConnectionsPanel
        brandId={brand.id}
        data={connections}
        connected={connected}
        connectError={connectError}
        wizard={wizard === "1"}
        returnedPlatform={platform ?? connected}
      />
      <BrandForm brand={brand} logoError={logoError} />
    </div>
  );
}
