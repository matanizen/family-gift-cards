"use client";

import { useEffect, useState } from "react";
import {
  ChevronDown,
  Loader2,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  addFamilyMemberAction,
  removeFamilyMemberAction,
} from "@/app/actions/vault";
import type { FamilyMember } from "@/lib/auth";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

interface FamilyMembersModalProps {
  currentMember: FamilyMember;
  members: FamilyMember[];
  onClose: () => void;
  onMembersChange: (members: FamilyMember[]) => void;
  onNotify: (message: string) => void;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/75 px-3.5 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none sm:text-sm";

export function FamilyMembersModal({
  currentMember,
  members,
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

  const isBusy = submitting || removingId !== null;

  useBodyScrollLock(true);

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

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await addFamilyMemberAction({ email, displayName, role });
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
      const res = await removeFamilyMemberAction(member.id);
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
                  חברי המשפחה המאושרים
                </h2>
                <p className="text-xs text-ink-muted">
                  רק כתובות אלו יכולות להתחבר לכספת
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
          {/* Existing Members */}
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

          {/* Add Member Form */}
          <form
            onSubmit={handleAdd}
            className="space-y-3 rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-ink">
              <UserPlus className="h-4 w-4 text-brand" />
              <span>הוספת בן/בת משפחה חדש</span>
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
