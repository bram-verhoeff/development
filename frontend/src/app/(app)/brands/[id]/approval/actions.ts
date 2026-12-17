"use server";

import { revalidatePath } from "next/cache";

import { ApiError, apiFetch } from "@/lib/api";
import type { ApprovalLink } from "@/lib/types";

const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : "unknown_error");

export async function createApprovalLink(
  brandId: number,
  postIds: number[],
): Promise<{ error?: string; link?: ApprovalLink & { token: string } }> {
  try {
    const link = await apiFetch<ApprovalLink & { token: string }>(`/brands/${brandId}/approval-links`, {
      method: "POST",
      body: JSON.stringify({ post_ids: postIds }),
    });
    revalidatePath(`/brands/${brandId}/approval`);
    return { link };
  } catch (e) {
    return { error: errorCode(e) };
  }
}

export async function revokeApprovalLink(brandId: number, linkId: number): Promise<{ error?: string }> {
  try {
    await apiFetch(`/brands/${brandId}/approval-links/${linkId}`, { method: "DELETE" });
  } catch (e) {
    return { error: errorCode(e) };
  }
  revalidatePath(`/brands/${brandId}/approval`);
  return {};
}
