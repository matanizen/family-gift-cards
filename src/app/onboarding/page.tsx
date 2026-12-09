import { Suspense } from "react";
import { redirect } from "next/navigation";
import { OnboardingClient } from "@/components/OnboardingClient";
import { getAuthorizedFamilyMember } from "@/lib/auth";

export const metadata = {
  title: "פתיחת כספת משפחתית",
};

async function OnboardingLoader({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const [auth, params] = await Promise.all([
    getAuthorizedFamilyMember(),
    searchParams,
  ]);
  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const wantsAdditionalVault = rawMode === "new";

  if (auth.status === "unconfigured") {
    return (
      <OnboardingClient
        email="demo@family-vault.local"
        defaultDisplayName="מתן"
        isLiveMode={false}
        hasExistingVault={true}
      />
    );
  }

  if (auth.status === "unauthenticated") {
    redirect("/login");
  }

  if (auth.status === "authorized" && !wantsAdditionalVault) {
    redirect("/");
  }

  const email = auth.email;
  const fallbackName = email.split("@")[0]?.replace(/[._-]+/g, " ") || "";

  return (
    <OnboardingClient
      email={email}
      defaultDisplayName={
        auth.status === "authorized" ? auth.member.displayName : fallbackName
      }
      isLiveMode={true}
      hasExistingVault={auth.status === "authorized"}
    />
  );
}

export default function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
          <div className="liquid-glass h-96 w-full max-w-md animate-pulse rounded-[32px]" />
        </main>
      }
    >
      <OnboardingLoader searchParams={searchParams} />
    </Suspense>
  );
}
