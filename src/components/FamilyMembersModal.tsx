"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  MessageCircle,
  Share2,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  createHouseholdInviteAction,
  listHouseholdInvitesAction,
  revokeHouseholdInviteAction,
} from "@/app/actions/household";
import {
  addFamilyMemberAction,
  removeFamilyMemberAction,
} from "@/app/actions/vault";
import type { FamilyMember, HouseholdE2eeMetadata } from "@/lib/auth";
import { unlockVaultWithPassphrase } from "@/lib/crypto/e2ee-client";
import {
  buildWhatsAppInviteUrl,
  type HouseholdInviteSummary,
} from "@/lib/invite-utils";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

interface FamilyMembersModalProps {
  currentMember: FamilyMember;
  members: FamilyMember[];
  e2eeMetadata?: HouseholdE2eeMetadata | null;
  onClose: () => void;
  onMembersChange: (members: FamilyMember[]) => void;
  onNotify: (message: string) => void;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/75 px-3.5 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none sm:text-sm";

function formatInviteExpiry(iso: string): string {
  try {
    return new Intl.DateTimeFormat("he-IL", {
      day: "numeric",
      month: "short",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function FamilyMembersModal({
  currentMember,
  members,
  e2eeMetadata = null,
  onClose,
  onMembersChange,
  onNotify,
}: FamilyMembersModalProps) {
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [submitting, setSubmitting] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // WhatsApp / Invite Link State
  const [invites, setInvites] = useState<HouseholdInviteSummary[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(true);
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Optional `#vk=` E2EE fragment embedding (never sent to server!)
  const [showEmbedKeyPrompt, setShowEmbedKeyPrompt] = useState(false);
  const [embedPassphrase, setEmbedPassphrase] = useState("");
  const [embeddingKey, setEmbeddingKey] = useState(false);
  const [hasEmbeddedKey, setHasEmbeddedKey] = useState(false);

  const isBusy =
    submitting ||
    removingId !== null ||
    creatingInvite ||
    revokingInviteId !== null ||
    embeddingKey;

  useBodyScrollLock(true);

  useEffect(() => {
    let cancelled = false;
    void listHouseholdInvitesAction()
      .then((res) => {
        if (cancelled) return;
        if (res.invites) {
          setInvites(res.invites);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingInvites(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, isBusy]);

  const handleCreateInvite = async () => {
    if (creatingInvite) return;
    setInviteError(null);
    setCreatingInvite(true);
    try {
      const res = await createHouseholdInviteAction({
        role: inviteRole,
        expiresInDays: 7,
        maxUses: 5,
        expectedHouseholdId: currentMember.householdId,
      });
      if (res.error || !res.token || !res.invite) {
        setInviteError(res.error ?? "יצירת קישור ההזמנה נכשלה.");
        return;
      }

      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const fullUrl = `${origin}/join/${res.token}`;
      setLatestInviteUrl(fullUrl);
      setCopiedInvite(false);
      setHasEmbeddedKey(false);
      setShowEmbedKeyPrompt(false);
      setEmbedPassphrase("");
      setInvites((prev) => [res.invite!, ...prev]);
      onNotify("קישור הזמנה ל-7 ימים נוצר — מוכן לשיתוף בוואטסאפ");
    } catch {
      setInviteError("שגיאת תקשורת ביצירת קישור ההזמנה. נסה שוב.");
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleEmbedE2eeKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!latestInviteUrl || !e2eeMetadata || embeddingKey) return;
    setInviteError(null);
    setEmbeddingKey(true);
    try {
      const { rawKeyB64Url } = await unlockVaultWithPassphrase({
        householdId: currentMember.householdId,
        passphrase: embedPassphrase,
        bundle: e2eeMetadata,
      });
      const baseWithoutHash = latestInviteUrl.split("#")[0];
      setLatestInviteUrl(`${baseWithoutHash}#vk=${rawKeyB64Url}`);
      setHasEmbeddedKey(true);
      setShowEmbedKeyPrompt(false);
      setEmbedPassphrase("");
      onNotify("מפתח הגישה צורף לקישור (נשאר בדפדפן ובוואטסאפ בלבד)");
    } catch {
      setInviteError("סיסמת הכספת שגויה. נסה שוב.");
    } finally {
      setEmbeddingKey(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!latestInviteUrl) return;
    try {
      await navigator.clipboard.writeText(latestInviteUrl);
      setCopiedInvite(true);
      onNotify("קישור ההזמנה הועתק ללוח");
      window.setTimeout(() => setCopiedInvite(false), 2500);
    } catch {
      onNotify("לא ניתן להעתיק אוטומטית — סמן והעתק ידנית");
    }
  };

  const handleNativeShareInvite = async () => {
    if (!latestInviteUrl || typeof navigator === "undefined" || !navigator.share) {
      return;
    }
    try {
      await navigator.share({
        title: `הזמנה אל ${currentMember.householdName}`,
        text: `הצטרף לכספת המשפחתית "${currentMember.householdName}"`,
        url: latestInviteUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (revokingInviteId) return;
    setInviteError(null);
    setRevokingInviteId(inviteId);
    try {
      const res = await revokeHouseholdInviteAction(
        inviteId,
        currentMember.householdId
      );
      if (res.error) {
        setInviteError(res.error);
        return;
      }
      setInvites((prev) => prev.filter((inv) => inv.id !== inviteId));
      onNotify("קישור ההזמנה בוטל");
    } catch {
      setInviteError("ביטול הקישור נכשל. נסה שוב.");
    } finally {
      setRevokingInviteId(null);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await addFamilyMemberAction({
        email,
        displayName,
        role,
        expectedHouseholdId: currentMember.householdId,
      });
      if (res.error || !res.member) {
        setError(res.error ?? "לא ניתן להוסיף את המשתמש.");
        return;
      }

      onMembersChange([...members, res.member]);
      setEmail("");
      setDisplayName("");
      setRole("member");
      onNotify(`${res.member.displayName} נוסף למשפחה`);
    } catch {
      setError("שגיאת תקשורת בעת הוספת המשתמש. בדוק את החיבור ונסה שוב.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (member: FamilyMember) => {
    if (removingId) return;
    setError(null);
    setRemovingId(member.id);
    try {
      const res = await removeFamilyMemberAction(
        member.id,
        currentMember.householdId
      );
      if (res.error) {
        setError(res.error);
        return;
      }
      onMembersChange(members.filter((m) => m.id !== member.id));
      onNotify(`${member.displayName} הוסר מהרשימה המאושרת`);
    } catch {
      setError("שגיאת תקשורת בעת הסרת המשתמש. נסה שוב.");
    } finally {
      setRemovingId(null);
      setConfirmRemoveId(null);
    }
  };

  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/45 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="family-members-title"
    >
      <div
        className="liquid-sheet animate-sheet-up pb-safe flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0">
          <div className="flex justify-center pt-2.5 sm:hidden">
            <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
          </div>
          <div className="flex items-center justify-between border-b border-hairline/80 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <Users className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2
                  id="family-members-title"
                  className="text-base font-bold tracking-tight text-ink"
                >
                  חברי המשפחה והזמנות
                </h2>
                <p className="text-xs text-ink-muted">
                  {currentMember.householdName} • רק חברים מאושרים רואים את הכספת
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              aria-label="סגור"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary hover:bg-hairline disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-5 py-5">
          {/* 1-Tap WhatsApp / Link Family Invites */}
          <section className="space-y-3 rounded-[22px] border border-brand/20 bg-brand-soft/35 p-4 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-ink">
                <Link2 className="h-4 w-4 text-brand" />
                <span>הזמנה מהירה בוואטסאפ (ללא הקלדת מייל)</span>
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-secondary">
              צור קישור הזמנה זמני ל-7 ימים ושלח לבן/בת הזוג בוואטסאפ. לחיצה
              אחת מחברת אותם ישירות לכספת שלכם.
            </p>

            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative sm:w-40">
                <select
                  aria-label="הרשאה לקישור ההזמנה"
                  value={inviteRole}
                  onChange={(e) =>
                    setInviteRole(e.target.value as "member" | "admin")
                  }
                  className={`${INPUT_CLASS} h-10 pl-8 text-base sm:text-xs`}
                >
                  <option value="member">חבר משפחה</option>
                  <option value="admin">מנהל משפחה</option>
                </select>
                <ChevronDown className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
              </div>

              <button
                id="create-invite-link-button"
                type="button"
                disabled={isBusy}
                onClick={handleCreateInvite}
                className="liquid-brand-btn flex h-10 flex-1 items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
              >
                {creatingInvite ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                <span>
                  {creatingInvite ? "מייצר קישור..." : "צור קישור הזמנה ל-7 ימים"}
                </span>
              </button>
            </div>

            {latestInviteUrl && (
              <div className="space-y-2.5 rounded-2xl border border-hairline bg-card/90 p-3">
                <div
                  dir="ltr"
                  className="truncate rounded-xl bg-subtle/80 px-3 py-2 font-mono text-[11px] text-ink-secondary select-all"
                >
                  {latestInviteUrl}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    id="share-invite-whatsapp-button"
                    href={buildWhatsAppInviteUrl({
                      householdName: currentMember.householdName,
                      inviteUrl: latestInviteUrl,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#25D366] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-opacity hover:opacity-90"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>שתף בוואטסאפ</span>
                  </a>
                  <button
                    id="copy-invite-link-button"
                    type="button"
                    onClick={handleCopyInvite}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
                  >
                    {copiedInvite ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedInvite ? "הועתק!" : "העתק"}</span>
                  </button>
                  {canNativeShare && (
                    <button
                      type="button"
                      onClick={handleNativeShareInvite}
                      aria-label="שתף קישור"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-card text-ink-secondary hover:border-brand hover:text-brand"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {currentMember.encryptionMode === "e2ee" &&
                  e2eeMetadata &&
                  (hasEmbeddedKey ? (
                    <div className="flex items-center gap-1.5 rounded-xl bg-brand-soft/60 px-3 py-1.5 text-[11px] font-medium text-brand">
                      <KeyRound className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        מפתח הפתיחה (#vk) צורף לקישור — לעולם לא נשלח לשרת!
                      </span>
                    </div>
                  ) : showEmbedKeyPrompt ? (
                    <form
                      onSubmit={handleEmbedE2eeKey}
                      className="space-y-2 rounded-xl border border-hairline bg-subtle/50 p-2.5"
                    >
                      <p className="text-[11px] text-ink-secondary">
                        הזן את סיסמת הכספת כדי לצרף את מפתח הפתיחה לקישור
                        הוואטסאפ (בן/בת הזוג יצטרפו ללא הקלדת סיסמה):
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          required
                          value={embedPassphrase}
                          onChange={(e) => setEmbedPassphrase(e.target.value)}
                          placeholder="סיסמת הכספת..."
                          className={`${INPUT_CLASS} h-9 text-base sm:text-xs`}
                        />
                        <button
                          type="submit"
                          disabled={embeddingKey || !embedPassphrase}
                          className="liquid-brand-btn flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold disabled:opacity-50"
                        >
                          {embeddingKey && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          <span>צרף</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowEmbedKeyPrompt(true);
                        setInviteError(null);
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-brand/40 bg-brand-soft/25 py-1.5 text-[11px] font-semibold text-brand hover:bg-brand-soft/50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>צרף מפתח פתיחה לקישור (הצטרפות ללא סיסמה)</span>
                    </button>
                  ))}
              </div>
            )}

            {inviteError && (
              <p
                role="alert"
                className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
              >
                {inviteError}
              </p>
            )}

            {!loadingInvites && invites.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-ink-secondary">
                  קישורים פעילים ({invites.length})
                </div>
                <ul className="space-y-1.5">
                  {invites.map((inv) => {
                    const isRevoking = revokingInviteId === inv.id;
                    return (
                      <li
                        key={inv.id}
                        className="flex items-center justify-between gap-2 rounded-2xl border border-hairline/80 bg-card/80 px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-ink">
                            <span>
                              {inv.role === "admin" ? "מנהל משפחה" : "חבר משפחה"}
                            </span>
                            <span className="text-ink-muted">•</span>
                            <span className="text-ink-secondary tabular-nums">
                              נוצל {inv.useCount}/{inv.maxUses}
                            </span>
                          </div>
                          <div className="text-[10px] text-ink-muted">
                            בתוקף עד {formatInviteExpiry(inv.expiresAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRevokeInvite(inv.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-hairline bg-card px-2.5 py-1 text-[11px] font-semibold text-ink-secondary hover:border-danger hover:text-danger disabled:opacity-50"
                        >
                          {isRevoking && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          <span>בטל</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>

          {/* Existing Members */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-ink">
              חברי הכספת ({members.length})
            </div>
            <ul className="space-y-2">
              {members.map((member) => {
                const isSelf = member.id === currentMember.id;
                const isConfirming = confirmRemoveId === member.id;
                const isRemoving = removingId === member.id;

                return (
                  <li
                    key={member.id}
                    className="flex items-center justify-between gap-3 rounded-[22px] border border-hairline/80 bg-card/70 px-4 py-3 backdrop-blur-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-ink">
                          {member.displayName}
                        </span>
                        {member.role === "admin" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
                            <Shield className="h-3 w-3" />
                            מנהל
                          </span>
                        )}
                        {isSelf && (
                          <span className="text-[11px] text-ink-muted">(אתה)</span>
                        )}
                      </div>
                      <div
                        dir="ltr"
                        className="truncate text-right font-mono text-xs text-ink-muted"
                      >
                        {member.email}
                      </div>
                    </div>

                    {!isSelf &&
                      (isConfirming ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isRemoving}
                            onClick={() => setConfirmRemoveId(null)}
                            className="rounded-full border border-hairline bg-card px-3 py-1 text-xs font-medium text-ink-secondary hover:bg-subtle"
                          >
                            ביטול
                          </button>
                          <button
                            type="button"
                            disabled={isRemoving}
                            onClick={() => handleRemove(member)}
                            className="inline-flex items-center gap-1 rounded-full bg-danger px-3 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
                          >
                            {isRemoving && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            הסר
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmRemoveId(member.id)}
                          aria-label={`הסר את ${member.displayName}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-hairline bg-card/90 text-ink-muted hover:border-danger hover:text-danger disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ))}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Add Member Directly by Email */}
          <form
            onSubmit={handleAdd}
            className="space-y-3 rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-ink">
              <UserPlus className="h-4 w-4 text-brand" />
              <span>או הוספה ישירה לפי כתובת Gmail</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor="member-name"
                  className="mb-1 block text-xs font-semibold text-ink-secondary"
                >
                  שם תצוגה *
                </label>
                <input
                  id="member-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="למשל: דנה"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="member-role"
                  className="mb-1 block text-xs font-semibold text-ink-secondary"
                >
                  הרשאה
                </label>
                <div className="relative">
                  <select
                    id="member-role"
                    value={role}
                    onChange={(e) =>
                      setRole(e.target.value as "member" | "admin")
                    }
                    className={`${INPUT_CLASS} pl-9`}
                  >
                    <option value="member">חבר משפחה</option>
                    <option value="admin">מנהל משפחה</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                </div>
              </div>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="member-email"
                className="mb-1 block text-xs font-semibold text-ink-secondary"
              >
                כתובת Gmail / Google *
              </label>
              <input
                id="member-email"
                type="email"
                dir="ltr"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="family.member@gmail.com"
                className={`${INPUT_CLASS} font-mono text-left`}
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-2xl bg-danger-soft px-3.5 py-2 text-xs font-medium text-danger"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isBusy}
              className="liquid-brand-btn flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{submitting ? "מוסיף..." : "אשר גישה לחשבון"}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
