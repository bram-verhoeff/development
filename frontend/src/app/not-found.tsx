import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { Logo } from "@/components/ui/Logo";
import { buttonClass } from "@/components/ui/styles";

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-4 text-center">
      <Logo />
      <h1 className="mt-8 text-3xl font-bold">{t("title")}</h1>
      <p className="mt-2 text-muted">{t("body")}</p>
      <Link href="/" className={`${buttonClass.primary} mt-6`}>
        {t("home")}
      </Link>
    </main>
  );
}
