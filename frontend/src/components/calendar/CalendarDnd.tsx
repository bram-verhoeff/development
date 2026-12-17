"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { schedulePost } from "@/app/(app)/posts/actions";
import { useToast } from "@/components/ui/Toast";
import { zonedToUtcIso } from "@/lib/time";

const MIME = "application/x-postpilot";
// Tijd voor een post die nog geen moment had
const DEFAULT_TIME = "09:00";

/** Maakt een post versleepbaar naar een dag in de kalender. `time` is "HH:MM" in Nederlandse tijd. */
export function DraggablePost({ id, time, children }: { id: number; time?: string; children: React.ReactNode }) {
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(MIME, JSON.stringify({ id, time: time ?? DEFAULT_TIME }));
        e.dataTransfer.effectAllowed = "move";
      }}
      className="cursor-grab active:cursor-grabbing"
    >
      {children}
    </div>
  );
}

/** Dagvak waar je een post op laat vallen; de tijd van de post blijft gelijk. */
export function DropDay({ day, className, children }: { day: string; className: string; children: React.ReactNode }) {
  const t = useTranslations("posts");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const toast = useToast();
  const [over, setOver] = useState(false);
  const [pending, startTransition] = useTransition();

  const drop = (e: React.DragEvent) => {
    setOver(false);
    const raw = e.dataTransfer.getData(MIME);
    if (!raw) return;
    e.preventDefault();
    const { id, time } = JSON.parse(raw) as { id: number; time: string };
    const moment = zonedToUtcIso(`${day}T${time}`);
    startTransition(async () => {
      const result = await schedulePost(id, moment);
      if (result.error) toast(tErrors.has(result.error) ? tErrors(result.error) : tErrors("unknown_error"), "error");
      else toast(t("toast.moved", { date: format.dateTime(new Date(moment), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) }));
    });
  };

  return (
    <div
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(MIME)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={drop}
      className={`${className} transition-colors ${over ? "bg-accent-soft ring-2 ring-accent ring-inset" : ""} ${pending ? "opacity-60" : ""}`}
    >
      {children}
    </div>
  );
}
