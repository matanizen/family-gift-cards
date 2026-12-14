import { Suspense } from "react";
import { redirect } from "next/navigation";
import { PageShellSkeleton } from "@/components/ui";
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
    <Suspense fallback={<PageShellSkeleton heightClass="h-64" />}>
      <UnauthorizedRedirect />
    </Suspense>
  );
}
