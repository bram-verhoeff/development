"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ApiError, apiFetch } from "@/lib/api";

export type WeekState = { error?: string };

/** Laat een week aan concepten schrijven, elk met een voorgesteld moment. */
export async function createWeekPlan(_prev: WeekState, formData: FormData): Promise<WeekState> {
  const payload = {
    brand_id: Number(formData.get("brand_id")),
    platforms: formData.getAll("platforms").map(String),
    posts_per_platform: Number(formData.get("posts_per_platform") ?? 3),
    week_start: String(formData.get("week_start") ?? ""),
    instructions: String(formData.get("instructions") ?? "").trim() || null,
  };
  if (!payload.brand_id) return { error: "choose_brand" };
  if (payload.platforms.length === 0) return { error: "choose_platform" };

  let runId: number;
  try {
    ({ run_id: runId } = await apiFetch<{ run_id: number }>("/week-plan", { method: "POST", body: JSON.stringify(payload) }));
  } catch (e) {
    return { error: e instanceof ApiError ? e.code : "unknown_error" };
  }
  revalidatePath("/posts");
  revalidatePath("/calendar");
  revalidatePath("/");
  redirect(`/posts?run=${runId}`);
}
