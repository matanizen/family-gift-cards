import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";
import { getAuthorizedFamilyMember } from "@/lib/auth";

export const metadata = {
  title: "אין הרשאת גישה",
};

async function UnauthorizedContent() {
  const auth = await getAuthorizedFamilyMember();

  if (auth.status === "authorized" || auth.status === "unconfigured") {
    redirect("/");
  }

  if (auth.status === "unauthenticated") {
    redirect("/login");
  }

  const email = auth.status === "unauthorized" ? auth.email : null;

  return (
    <section className="liquid-glass w-full max-w-md rounded-[32px] p-6 text-center sm:p-8">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-soft text-warning">
        <ShieldAlert className="h-7 w-7" />
      </div>

      <h1 className="mt-5 text-xl font-bold tracking-tight text-ink">
        לחשבון זה אין גישה לכספת
      </h1>

      {email && (
        <p
          dir="ltr"
          className="mt-2 inline-block rounded-full bg-subtle/85 px-3.5 py-1 font-mono text-xs font-medium text-ink-secondary"
        >
          {email}
        </p>
      )}

      <p className="mt-3 text-sm leading-relaxed text-ink-secondary">
        הכספת המשפחתית סגורה לחברי המשפחה המאושרים בלבד. אם זה החשבון הנכון,
        בקש ממנהל המשפחה להוסיף את כתובת המייל שלך לרשימה המאושרת.
      </p>

      <div className="mt-6">
        <SignOutButton label="התנתק והחלף חשבון Google" variant="solid" />
      </div>
    </section>
  );
}

export default function UnauthorizedPage() {
  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
      <Suspense
        fallback={
          <div className="liquid-glass h-64 w-full max-w-md animate-pulse rounded-[32px]" />
        }
      >
        <UnauthorizedContent />
      </Suspense>
    </main>
  );
}
