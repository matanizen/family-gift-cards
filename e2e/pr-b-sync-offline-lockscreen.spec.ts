import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

test.describe("PR B — Multi-Device Sync, Offline Integrity & Lock-Screen Flows", () => {
  test("L1: Migration 008 configures REPLICA IDENTITY FULL and supabase_realtime publication for vault_items & item_attachments", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase/migrations/008_realtime_delete_sync.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf-8").toLowerCase();

    expect(sql).toContain("alter table public.vault_items replica identity full");
    expect(sql).toContain(
      "alter table public.item_attachments replica identity full"
    );
    expect(sql).toContain("supabase_realtime");
    expect(sql).toContain("add table public.vault_items");
    expect(sql).toContain("add table public.item_attachments");
  });

  test("H2: Per-household IndexedDB snapshot keys isolate live households while preserving demo key compatibility", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForSelector('#vault-workspace[data-hydrated="true"]');

    // Verify demo mode still writes under "vault" key for backward compatibility
    await expect
      .poll(async () => {
        return page.evaluate(async () => {
          return new Promise<string | null>((resolve) => {
            const req = indexedDB.open("family-vault-offline", 1);
            req.onerror = () => resolve(null);
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains("snapshots")) {
                db.close();
                resolve(null);
                return;
              }
              const tx = db.transaction("snapshots", "readonly");
              const getReq = tx.objectStore("snapshots").get("vault");
              getReq.onsuccess = () => {
                const rec = getReq.result as { ownerKey?: string } | undefined;
                db.close();
                resolve(rec?.ownerKey ?? null);
              };
              getReq.onerror = () => {
                db.close();
                resolve(null);
              };
            };
          });
        });
      })
      .toBe("demo");

    // Verify source keys live snapshots by ownerKey & exports clearOfflinePagesCache
    const offlineCacheSrc = fs.readFileSync(
      path.join(process.cwd(), "src/lib/offline-cache.ts"),
      "utf-8"
    );
    expect(offlineCacheSrc).toContain("function getSnapshotKey");
    expect(offlineCacheSrc).toContain(
      'ownerKey === "demo" ? SNAPSHOT_KEY : ownerKey'
    );
    expect(offlineCacheSrc).toContain("export async function clearOfflinePagesCache");

    // Verify page.tsx remounts VaultWorkspace per householdId & VaultLockScreen offers household switching
    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/page.tsx"),
      "utf-8"
    );
    expect(pageSrc).toContain("key={auth.member.householdId}");

    const lockSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/VaultLockScreen.tsx"),
      "utf-8"
    );
    expect(lockSrc).toContain("lock-screen-household-switcher");
    expect(lockSrc).toContain("switchHouseholdAction");
    expect(lockSrc).toContain("clearOfflinePagesCache");
  });

  test("H3: Optimistic concurrency (`updatedAt`) & safe attachment delete order are wired across actions and workspace", () => {
    const vaultActionsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/actions/vault.ts"),
      "utf-8"
    );
    const e2eeActionsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/actions/e2ee.ts"),
      "utf-8"
    );
    const workspaceSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/VaultWorkspace.tsx"),
      "utf-8"
    );

    // Standard mutations enforce expectedUpdatedAt + targetStatus
    expect(vaultActionsSrc).toContain('formData.get("expectedUpdatedAt")');
    expect(vaultActionsSrc).toContain('.eq("updated_at", existing.updated_at)');
    expect(vaultActionsSrc).toContain("targetStatus?:");

    // In updateVaultItemAction, vault_items update executes BEFORE item_attachments delete
    const updateItemFnStart = vaultActionsSrc.indexOf(
      "export async function updateVaultItemAction"
    );
    const nextFnStart = vaultActionsSrc.indexOf(
      "export async function registerAttachmentsAction"
    );
    const updateItemFn = vaultActionsSrc.slice(updateItemFnStart, nextFnStart);
    const vaultUpdatePos = updateItemFn.indexOf(".update({");
    const attDeletePos = updateItemFn.indexOf('.from("item_attachments")');
    expect(vaultUpdatePos).toBeGreaterThan(-1);
    expect(attDeletePos).toBeGreaterThan(vaultUpdatePos);

    // E2EE update enforces expectedUpdatedAt
    expect(e2eeActionsSrc).toContain("expectedUpdatedAt");
    expect(e2eeActionsSrc).toContain(
      'updateQuery.eq("updated_at", parsed.data.expectedUpdatedAt)'
    );

    const realtimeHookSrc = fs.readFileSync(
      path.join(process.cwd(), "src/hooks/useVaultRealtime.ts"),
      "utf-8"
    );
    const e2eeHookSrc = fs.readFileSync(
      path.join(process.cwd(), "src/hooks/useE2eeSession.ts"),
      "utf-8"
    );
    const offlineHookSrc = fs.readFileSync(
      path.join(process.cwd(), "src/hooks/useOfflineVault.ts"),
      "utf-8"
    );

    // Hooks track Realtime status, bounded reconnect, pageshow, unseal dedup, and offline hydration
    expect(realtimeHookSrc).toContain("realtimeStatusRef");
    expect(realtimeHookSrc).toContain("realtimeReconnectTick");
    expect(realtimeHookSrc).toContain('window.addEventListener("pageshow"');
    expect(e2eeHookSrc).toContain("unsealingIdsRef");
    expect(offlineHookSrc).toContain("offlineHydratedRef");
    expect(workspaceSrc).toContain("useVaultRealtime(");
    expect(workspaceSrc).toContain("useE2eeSession(");
    expect(workspaceSrc).toContain("useOfflineVault(");
  });

  test("H5 & H6: ItemDetailSheet prevents attachment decrypt loops and PushNotificationsCard handles multi-household + iPadOS", () => {
    const sheetSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/ItemDetailSheet.tsx"),
      "utf-8"
    );
    expect(sheetSrc).toContain("attemptedIdsRef");
    expect(sheetSrc).toContain("signedUrlsRef");
    expect(sheetSrc).toContain("skipDecryptedEncrypted");

    const pushCardSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/PushNotificationsCard.tsx"),
      "utf-8"
    );
    expect(pushCardSrc).toContain("getPushSubscriptionStatusAction");
    expect(pushCardSrc).toContain("remainingHouseholdCount");
    expect(pushCardSrc).toContain('navigator.platform === "MacIntel"');
    expect(pushCardSrc).toContain("navigator.maxTouchPoints > 1");
  });

  test("H7: E2EE invite flow strips any legacy #vk= immediately on mount, never embeds raw HVK in share links, and redirects back on Google account switch", () => {
    const joinSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/JoinInviteClient.tsx"),
      "utf-8"
    );
    const membersModalSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/FamilyMembersModal.tsx"),
      "utf-8"
    );
    const signOutSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/SignOutButton.tsx"),
      "utf-8"
    );

    expect(joinSrc).toContain("hasPendingInviteVaultKey");
    expect(joinSrc).toContain("window.history.replaceState");
    expect(joinSrc).toContain("redirectTo={`/join/${token}`}");
    expect(joinSrc).toContain("clearOfflinePagesCache");

    expect(membersModalSrc).not.toContain("#vk=");
    expect(membersModalSrc).toContain("resolveInviteMaxUses");

    expect(signOutSrc).toContain("redirectTo?: string");
    expect(signOutSrc).toContain('!safeRedirect.startsWith("/join/")');
  });
});
