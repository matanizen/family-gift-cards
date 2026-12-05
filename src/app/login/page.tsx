import Image from "next/image";
import { Lock, ShieldCheck } from "lucide-react";
import { GoogleSignInButton } from "@/components/GoogleSignInButton";

export const metadata = {
  title: "התחברות",
};

export default function LoginPage() {
  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <section className="vault-card w-full max-w-md rounded-3xl p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <Image
            src="/icons/icon-192.png"
            alt="הכספת המשפחתית"
            width={76}
            height={76}
            priority
            className="rounded-2xl shadow-md"
          />

          <h1 className="mt-5 text-2xl font-bold tracking-tight text-ink">
            הכספת המשפחתית
          </h1>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-ink-secondary">
            שוברי מתנה, זיכויים ומסמכים חשובים במקום אחד מאובטח לכל המשפחה.
          </p>
        </div>

        <div className="mt-7">
          <GoogleSignInButton />
        </div>

        <div className="mt-6 space-y-2.5 rounded-2xl border border-hairline bg-canvas p-4 text-xs text-ink-secondary">
          <div className="flex items-center gap-2 font-semibold text-brand">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>גישה מאובטחת למשפחה בלבד</span>
          </div>
          <p className="leading-relaxed">
            רק כתובות Google המופיעות ברשימה המאושרת של המשפחה יכולות לצפות או
            לערוך פריטים בכספת.
          </p>
          <div className="flex items-center gap-1.5 pt-1 text-[11px] text-ink-muted">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>מוגן באמצעות HTTPS, OAuth 2.0 ו-Row-Level Security</span>
          </div>
        </div>
      </section>
    </main>
  );
}
