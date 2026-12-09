import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAuthorizedFamilyMember } from "@/lib/auth";

export const metadata = {
  title: "הקמת כספת משפחתית",
};

async function UnauthorizedRedirect(): Promise<null> {
  const auth = await getAuthorizedFamilyMember();

  if (auth.status === "authorized" || auth.status === "unconfigured") {
    redirect("/");
  }

  if (auth.status === "unauthenticated") {
    redirect("/login");
  }

  redirect("/onboarding");
}

export default function UnauthorizedPage() {
  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
      <Suspense
        fallback={
          <div className="liquid-glass h-64 w-full max-w-md animate-pulse rounded-[32px]" />
        }
      >
        <UnauthorizedRedirect />
      </Suspense>
    </main>
  );
}
