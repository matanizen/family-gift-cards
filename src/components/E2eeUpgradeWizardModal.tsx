"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  enableHouseholdE2eeAction,
  getAllHouseholdAttachmentSignedUrlsAction,
} from "@/app/actions/e2ee";
import type { FamilyMember } from "@/lib/auth";
import {
  createHouseholdE2eeSetup,
  encryptVaultItemPayload,
  generateRecoveryKey,
} from "@/lib/crypto/e2ee-client";
import { saveHouseholdVaultKey } from "@/lib/crypto/e2ee-keystore";
import { uploadEncryptedBytesToSupabase } from "@/lib/direct-upload";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import type { VaultItem } from "@/types/vault";

interface E2eeUpgradeWizardModalProps {
  currentMember: FamilyMember;
  items: VaultItem[];
  onClose: () => void;
  onUpgraded: (vaultKey: CryptoKey) => void;
  onNotify: (message: string) => void;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/85 px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none sm:text-sm";

export function E2eeUpgradeWizardModal({
  currentMember,
  items,
  onClose,
  onUpgraded,
  onNotify,
}: E2eeUpgradeWizardModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [recoveryKey] = useState<string>(() => generateRecoveryKey());
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [savedConfirmed, setSavedConfirmed] = useState(false);

  const [progressLabel, setProgressLabel] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [migrating, setMigrating] = useState(false);

  useBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !migrating) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, migrating]);

  const handleCopyRecoveryKey = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopiedRecovery(true);
      onNotify("מפתח השחזור הועתק ללוח — שמור אותו במקום בטוח!");
      window.setTimeout(() => setCopiedRecovery(false), 3000);
    } catch {
      onNotify("לא ניתן להעתיק אוטומטית — העתק ידנית או הורד קובץ");
    }
  };

  const handleDownloadRecoveryFile = () => {
    const content = [
      `הכספת המשפחתית — מפתח שחזור להצפנה מקצה לקצה (Zero-Knowledge)`,
      `שם הכספת: ${currentMember.householdName}`,
      `נוצר בתאריך: ${new Date().toLocaleDateString("he-IL")}`,
      ``,
      `מפתח שחזור (24 תווים):`,
      recoveryKey,
      ``,
      `שמור קובץ זה במקום בטוח (למשל מנהל סיסמאות או הדפסה בבית).`,
      `אין לשרת עותק של הסיסמה או של מפתח השחזור.`,
    ].join("\n");

    const blob = new Blob(["\uFEFF" + content], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `family-vault-recovery-key.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify("קובץ מפתח השחזור הורד");
  };

  const handleStartMigration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (migrating) return;
    setError(null);

    if (passphrase.length < 8) {
      setError("סיסמת הכספת חייבת להכיל לפחות 8 תווים.");
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError("אימות הסיסמה אינו תואם.");
      return;
    }
    if (!savedConfirmed) {
      setError("יש לאשר ששמרת את מפתח השחזור במקום בטוח לפני המשך ההצפנה.");
      return;
    }

    setStep(3);
    setMigrating(true);
    setProgressPct(10);
    setProgressLabel("מייצר מפתחות AES-256 ו-RSA-OAEP מאובטחים בדפדפן...");

    try {
      const householdId = currentMember.householdId;

      // 1. Generate all client-only E2EE key material
      const setup = await createHouseholdE2eeSetup({
        householdId,
        passphrase,
        recoveryKey,
      });

      // 2. Fetch and re-encrypt all existing plaintext attachments into `.enc` blobs
      setProgressPct(25);
      setProgressLabel("בודק קבצים ותמונות קיימים להצפנה...");
      const attListRes = await getAllHouseholdAttachmentSignedUrlsAction(
        householdId
      );
      if (attListRes.error) {
        throw new Error(attListRes.error);
      }

      const plainAttachments = attListRes.attachments ?? [];
      const migratedAttachments: Array<{
        id: string;
        itemId: string;
        oldStoragePath: string;
        newStoragePath: string;
        encIv: string;
        fileSizeBytes: number;
      }> = [];

      for (let i = 0; i < plainAttachments.length; i++) {
        const att = plainAttachments[i];
        setProgressLabel(
          `מצפין קובץ ${i + 1} מתוך ${plainAttachments.length}...`
        );
        setProgressPct(
          25 + Math.round(((i + 1) / Math.max(1, plainAttachments.length)) * 35)
        );

        const res = await fetch(att.signedUrl);
        if (!res.ok) {
          throw new Error("הורדת קובץ קיים לצורך הצפנה נכשלה. נסה שוב.");
        }
        const plainBytes = await res.arrayBuffer();
        const uploaded = await uploadEncryptedBytesToSupabase({
          householdId,
          itemId: att.itemId,
          plainBytes,
          vaultKey: setup.vaultKey,
        });

        migratedAttachments.push({
          id: att.id,
          itemId: att.itemId,
          oldStoragePath: att.storagePath,
          newStoragePath: uploaded.storagePath,
          encIv: uploaded.encIv,
          fileSizeBytes: uploaded.fileSizeBytes,
        });
      }

      // 3. Encrypt every existing item payload client-side
      setProgressPct(65);
      const migratedItems: Array<{ id: string; e2eePayload: string }> = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setProgressLabel(`מצפין פריט ${i + 1} מתוך ${items.length}...`);
        setProgressPct(
          65 + Math.round(((i + 1) / Math.max(1, items.length)) * 20)
        );
        const e2eePayload = await encryptVaultItemPayload(
          item,
          setup.vaultKey,
          householdId
        );
        migratedItems.push({ id: item.id, e2eePayload });
      }

      // 4. Commit encrypted items, encrypted attachment pointers & E2EE household bundle
      setProgressPct(90);
      setProgressLabel("שומר את הכספת המוצפנת ומנקה קבצים לא מוצפנים...");
      const commitRes = await enableHouseholdE2eeAction({
        expectedHouseholdId: householdId,
        bundle: {
          salt: setup.bundle.salt,
          wrappedKeyPassphrase: setup.bundle.wrappedKeyPassphrase,
          wrappedKeyRecovery: setup.bundle.wrappedKeyRecovery,
          keyVerifier: setup.bundle.keyVerifier,
          publicKeyJwk: setup.bundle.publicKeyJwk as Record<string, unknown>,
          wrappedPrivateKey: setup.bundle.wrappedPrivateKey,
        },
        migratedItems,
        migratedAttachments,
      });

      if (commitRes.error) {
        throw new Error(commitRes.error);
      }

      // 5. Persist non-extractable Vault Key in IndexedDB (scoped to this user + household)
      await saveHouseholdVaultKey(
        householdId,
        setup.vaultKey,
        currentMember.email
      );
      setProgressPct(100);
      setProgressLabel("ההצפנה מקצה לקצה הופעלה בהצלחה!");

      onNotify("הכספת שודרגה להצפנה מקצה לקצה (Zero-Knowledge)!");
      onUpgraded(setup.vaultKey);
    } catch (err) {
      setMigrating(false);
      setStep(2);
      setError(
        err instanceof Error
          ? err.message
          : "שדרוג ההצפנה נכשל. אף נתון לא אבד — נסה שוב."
      );
    }
  };

  return (
    <div
      id="e2ee-upgrade-wizard-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="e2ee-wizard-title"
      className="fixed inset-0 z-[55] flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!migrating) onClose();
      }}
    >
      <div
        className="liquid-sheet animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
        </div>

        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/80 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="e2ee-wizard-title"
                className="truncate text-base font-bold tracking-tight text-ink"
              >
                הצפנה מקצה לקצה (Zero-Knowledge)
              </h2>
              <p className="truncate text-xs text-ink-muted">
                שלב {step} מתוך 3 • {currentMember.householdName}
              </p>
            </div>
          </div>

          {!migrating && (
            <button
              type="button"
              onClick={onClose}
              aria-label="סגור"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary hover:bg-hairline hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="rounded-[22px] border border-brand/25 bg-brand-soft/40 p-4 text-xs leading-relaxed text-ink-secondary">
                <div className="flex items-center gap-2 font-bold text-brand">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>מה משתנה במצב Zero-Knowledge?</span>
                </div>
                <ul className="mt-2.5 list-disc space-y-1.5 pr-4">
                  <li>
                    <strong className="text-ink">
                      כל שמות השוברים, הקודים, היתרות, ההערות והתמונות/PDF
                    </strong>{" "}
                    מוצפנים ישירות בדפדפן לפני השליחה לענן.
                  </li>
                  <li>
                    אפילו מפעיל האפליקציה או גישה מלאה ל-Supabase{" "}
                    <strong className="text-ink">
                      לא יכולים לקרוא אף מילה או תמונה
                    </strong>{" "}
                    מהכספת שלך.
                  </li>
                  <li>
                    תזכורות התפוגה היומיות ושיתוף מהאייפון (Shortcuts) ממשיכים
                    לעבוד בצורה מאובטחת עם הצפנת מפתח ציבורי (Sealed Box).
                  </li>
                </ul>
              </div>

              <div className="rounded-[22px] border border-warning/35 bg-warning-soft/50 p-4 text-xs leading-relaxed text-ink-secondary">
                <div className="flex items-center gap-2 font-bold text-warning">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>חשוב לדעת לפני ההפעלה</span>
                </div>
                <p className="mt-1.5">
                  במצב Zero-Knowledge אין לנו עותק של סיסמת הכספת או מפתח
                  השחזור. אם תשכחו את הסיסמה ותאבדו את מפתח השחזור —{" "}
                  <strong className="text-ink">
                    אף אחד לא יוכל לשחזר את הנתונים המוצפנים.
                  </strong>
                </p>
              </div>

              <button
                id="e2ee-wizard-next-step"
                type="button"
                onClick={() => setStep(2)}
                className="liquid-brand-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold"
              >
                <span>הבנתי, המשך להגדרת סיסמה ומפתח שחזור</span>
              </button>
            </div>
          )}

          {step === 2 && (
            <form onSubmit={handleStartMigration} className="space-y-4">
              <div>
                <label
                  htmlFor="e2ee-passphrase-input"
                  className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                >
                  בחר סיסמת כספת משפחתית (לפחות 8 תווים) *
                </label>
                <div className="relative">
                  <input
                    id="e2ee-passphrase-input"
                    type={showPassphrase ? "text" : "password"}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="למשל משפט קל לזכור למשפחה..."
                    className={`${INPUT_CLASS} pl-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    aria-label={showPassphrase ? "הסתר סיסמה" : "הצג סיסמה"}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                  >
                    {showPassphrase ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="e2ee-confirm-passphrase-input"
                  className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                >
                  אימות סיסמת הכספת *
                </label>
                <input
                  id="e2ee-confirm-passphrase-input"
                  type={showPassphrase ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="הקלד שוב את הסיסמה..."
                  className={INPUT_CLASS}
                />
              </div>

              {/* 24-Char Recovery Key Box */}
              <div className="space-y-2.5 rounded-[22px] border border-brand/25 bg-card/80 p-4">
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <KeyRound className="h-4 w-4 text-brand" />
                  <span>מפתח השחזור שלך (שמור במקום בטוח!)</span>
                </div>
                <div
                  id="e2ee-recovery-key-display"
                  dir="ltr"
                  className="rounded-xl bg-subtle px-3 py-2.5 text-center font-mono text-sm font-bold tracking-wider text-ink select-all"
                >
                  {recoveryKey}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyRecoveryKey}
                    className="flex items-center justify-center gap-1.5 rounded-full border border-hairline bg-card py-2 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
                  >
                    {copiedRecovery ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedRecovery ? "הועתק!" : "העתק מפתח"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadRecoveryFile}
                    className="flex items-center justify-center gap-1.5 rounded-full border border-hairline bg-card py-2 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
                  >
                    <Download className="h-3.5 w-3.5 text-brand" />
                    <span>הורד קובץ גיבוי</span>
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-hairline/80 bg-card/70 p-3 text-xs text-ink-secondary">
                <input
                  id="e2ee-saved-recovery-checkbox"
                  type="checkbox"
                  checked={savedConfirmed}
                  onChange={(e) => setSavedConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-hairline accent-brand"
                />
                <span>
                  שמרתי את מפתח השחזור במקום בטוח, ואני מבין שבלעדיו ובלי
                  הסיסמה לא ניתן יהיה לשחזר את הכספת.
                </span>
              </label>

              {error && (
                <p
                  role="alert"
                  className="rounded-2xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
                >
                  {error}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="h-11 rounded-full border border-hairline bg-card px-5 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                >
                  חזרה
                </button>
                <button
                  id="e2ee-start-migration-button"
                  type="submit"
                  className="liquid-brand-btn flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-sm font-semibold"
                >
                  <Lock className="h-4 w-4" />
                  <span>הצפן את הכספת ({items.length} פריטים)</span>
                </button>
              </div>
            </form>
          )}

          {step === 3 && (
            <div className="space-y-5 py-6 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-brand-soft text-brand">
                <Loader2 className="h-8 w-8 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-bold text-ink">
                  מצפין את הכספת בדפדפן...
                </h3>
                <p className="mt-1 text-xs text-ink-secondary">
                  {progressLabel}
                </p>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-subtle">
                <div
                  className="h-full rounded-full bg-brand transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[11px] text-ink-muted">
                נא לא לסגור את החלון עד לסיום ההצפנה.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
