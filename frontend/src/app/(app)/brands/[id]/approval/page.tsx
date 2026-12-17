import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ApprovalManager } from "@/components/approval/ApprovalManager";
import { PageHeader } from "@/components/ui/PageHeader";
import { ApiError, apiFetch } from "@/lib/api";
import type { ApprovalLink, Brand, Post } from "@/lib/types";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("approval"))("title") };
}

export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const t = await getTranslations("approval");

  let brand: Brand, posts: Post[], links: ApprovalLink[];
  try {
    [brand, posts, links] = await Promise.all([
      apiFetch<Brand>(`/brands/${id}`),
      apiFetch<Post[]>(`/posts?brand_id=${id}&status=concept&limit=100`),
      apiFetch<ApprovalLink[]>(`/brands/${id}/approval-links`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422)) notFound();
    throw e;
  }

  return (
    <div>
      <Link href={`/brands/${id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground">
        <ArrowLeft size={16} /> {t("back")}
      </Link>
      <PageHeader title={`${t("title")}: ${brand.name}`} description={t("description")} />
      <ApprovalManager brandId={id} posts={posts} links={links} />
    </div>
  );
}
