import { Suspense } from "react";
import { redirect } from "next/navigation";
import { VaultWorkspace } from "@/components/VaultWorkspace";
import { DEMO_VAULT_ITEMS } from "@/data/demo-items";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import {
  getHouseholdVaultAggregates,
  listFamilyMembers,
  listVaultItemsPage,
} from "@/lib/vault-repository";

/**
 * Authenticated server loader wrapped in <Suspense> per Next.js 16 Cache Components:
 * reading cookies/session happens dynamically per request while the shell streams immediately.
 */
async function AuthenticatedVaultLoader() {
  const auth = await getAuthorizedFamilyMember();

  if (auth.status === "unconfigured") {
    return <VaultWorkspace initialItems={DEMO_VAULT_ITEMS} isLiveMode={false} />;
  }

  if (auth.status === "unauthenticated") {
    redirect("/login");
  }

  if (auth.status === "unauthorized") {
    redirect("/onboarding");
  }

  const dek = await resolveHouseholdDek({
    householdId: auth.member.householdId,
    wrappedDek: auth.wrappedDek,
    createIfMissing: false,
  });

  const [page, aggregates, familyMembers] = await Promise.all([
    listVaultItemsPage(auth.member.householdId, dek),
    getHouseholdVaultAggregates(auth.member.householdId),
    auth.member.role === "admin"
      ? listFamilyMembers(
          auth.member.householdId,
          auth.member.householdName,
          auth.member.encryptionMode
        )
      : Promise.resolve([]),
  ]);

  return (
    <VaultWorkspace
      key={auth.member.householdId}
      initialItems={page.items}
      initialTotalCount={page.totalCount}
      initialAggregates={aggregates}
      isLiveMode={true}
      currentMember={auth.member}
      households={auth.households}
      e2eeMetadata={auth.e2eeMetadata}
      initialFamilyMembers={familyMembers}
    />
  );
}

function VaultLoadingSkeleton() {
  return (
    <div className="min-h-dvh bg-canvas px-4 py-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="h-12 w-48 animate-pulse rounded-2xl bg-subtle" />
        <div className="h-40 w-full animate-pulse rounded-3xl bg-brand/20" />
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="h-36 animate-pulse rounded-2xl bg-card" />
          <div className="h-36 animate-pulse rounded-2xl bg-card" />
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<VaultLoadingSkeleton />}>
      <AuthenticatedVaultLoader />
    </Suspense>
  );
}
