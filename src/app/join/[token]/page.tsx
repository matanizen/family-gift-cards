import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, Clock, ShieldAlert } from "lucide-react";
import { JoinInviteClient } from "@/components/JoinInviteClient";
import { previewHouseholdInvite } from "@/lib/invites";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = {
  title: "הצטרפות לכספת המשפחתית",
};

function InvalidInviteCard({
  title,
  description,
  icon: Icon,
  isSignedIn = true,
}: {
  title: string;
  description: string;
  icon: typeof AlertTriangle;
  isSignedIn?: boolean;
}) {
  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
      <section className="liquid-glass w-full max-w-md rounded-[32px] p-6 text-center sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-soft text-warning">
          <Icon className="h-7 w-7" />
        </div>
        <h1 className="mt-5 text-xl font-bold tracking-tight text-ink">
          {title}
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary">
          {description}
        </p>
        <div className="mt-6 flex flex-col gap-2.5">
          <Link
            href={isSignedIn ? "/onboarding" : "/login?next=/onboarding"}
            className="liquid-brand-btn flex h-11 w-full items-center justify-center rounded-full text-sm font-semibold"
          >
            {isSignedIn
              ? "פתח כספת חדשה או הדבק קישור אחר"
              : "התחבר ופתח כספת משלך"}
          </Link>
          <Link
            href="/"
            className="flex h-10 w-full items-center justify-center rounded-full text-xs font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            {isSignedIn ? "חזרה לדף הבית" : "דף ההתחברות"}
          </Link>
        </div>
      </section>
    </main>
  );
}

async function JoinInviteLoader({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <InvalidInviteCard
        title="קישור ההזמנה אינו פעיל במצב דמו"
        description="קישורי הזמנה משפחתיים פועלים רק כאשר חיבור הענן (Supabase) מוגדר."
        icon={ShieldAlert}
      />
    );
  }

  // Check session + invite preview concurrently so invalid-invite CTAs know auth state
  const supabase = await createSupabaseServerClient();
  const [preview, userRes] = await Promise.all([
    previewHouseholdInvite(token),
    supabase.auth.getUser(),
  ]);
  const user = userRes.data.user;
  const isSignedIn = Boolean(user?.email);

  if (preview.status === "expired") {
    return (
      <InvalidInviteCard
        title="תוקף קישור ההזמנה פג"
        description="קישור ההזמנה הזה כבר אינו בתוקף. בקש ממנהל המשפחה ליצור קישור חדש מתוך 'ניהול משפחה' ולשלוח שוב בוואטסאפ."
        icon={Clock}
        isSignedIn={isSignedIn}
      />
    );
  }

  if (preview.status === "exhausted") {
    return (
      <InvalidInviteCard
        title="קישור ההזמנה כבר נוצל במלואו"
        description="קישור זה הגיע למספר המרבי של מצטרפים. בקש ממנהל המשפחה לשלוח קישור הזמנה חדש."
        icon={AlertTriangle}
        isSignedIn={isSignedIn}
      />
    );
  }

  if (preview.status === "unconfigured") {
    return (
      <InvalidInviteCard
        title="שירות ההזמנות טרם הוגדר בשרת"
        description="יש להגדיר את המשתנה SUPABASE_SERVICE_ROLE_KEY בשרת כדי להפעיל הצטרפות באמצעות קישור הזמנה."
        icon={ShieldAlert}
        isSignedIn={isSignedIn}
      />
    );
  }

  if (preview.status !== "valid") {
    return (
      <InvalidInviteCard
        title="קישור ההזמנה לא נמצא"
        description="ייתכן שהקישור בוטל על ידי מנהל המשפחה או שהועתק חלקית. בדוק שהקישור מלא ובקש קישור חדש במידת הצורך."
        icon={ShieldAlert}
        isSignedIn={isSignedIn}
      />
    );
  }

  const userEmail = user?.email?.trim().toLowerCase() ?? null;
  const fullNameFromGoogle =
    typeof user?.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
  const defaultDisplayName =
    fullNameFromGoogle ||
    (userEmail ? userEmail.split("@")[0]?.replace(/[._-]+/g, " ") : "") ||
    "";

  return (
    <JoinInviteClient
      token={token}
      householdId={preview.householdId}
      householdName={preview.householdName}
      encryptionMode={preview.encryptionMode}
      role={preview.role}
      expiresAt={preview.expiresAt}
      isSignedIn={Boolean(userEmail)}
      userEmail={userEmail}
      defaultDisplayName={defaultDisplayName}
      isLiveMode={true}
    />
  );
}

export default function JoinInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
          <div className="liquid-glass h-80 w-full max-w-md animate-pulse rounded-[32px]" />
        </main>
      }
    >
      <JoinInviteLoader params={params} />
    </Suspense>
  );
}
