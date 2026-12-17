"use server";

import { ApiError, publicApiFetch } from "@/lib/api";
import type { ReviewPost } from "@/lib/types";

export type DecisionResult = { error?: string; post?: ReviewPost };

/** Reactie van de klant. Het token uit de link is de toegang; er is geen login. */
export async function decide(
  token: string,
  postId: number,
  decision: "approved" | "changes",
  revision: string,
  comment = "",
): Promise<DecisionResult> {
  try {
    const post = await publicApiFetch<ReviewPost>(`/review/${encodeURIComponent(token)}/posts/${Number(postId)}`, {
      method: "POST",
      body: JSON.stringify({ decision, revision, comment }),
    });
    return { post };
  } catch (e) {
    return { error: e instanceof ApiError ? e.code : "unknown_error" };
  }
}
