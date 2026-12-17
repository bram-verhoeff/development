"use server";

import { ApiError, publicApiFetch } from "@/lib/api";

export type WaitlistState = { error?: string; done?: boolean };

const ROLES = ["freelancer", "bureau", "ondernemer", "anders"];

export async function joinWaitlist(_prev: WaitlistState, formData: FormData): Promise<WaitlistState> {
  // Onzichtbaar veld: alleen bots vullen het in
  if (formData.get("website")) return { done: true };
  const role = String(formData.get("role") ?? "");
  try {
    await publicApiFetch("/waitlist", {
      method: "POST",
      body: JSON.stringify({ email: String(formData.get("email") ?? "").trim(), role: ROLES.includes(role) ? role : "" }),
    });
  } catch (e) {
    if (!(e instanceof ApiError)) return { error: "unknown_error" };
    return { error: e.status === 422 ? "invalid_email" : e.code };
  }
  return { done: true };
}
