"use client";

import { useEffect, useState } from "react";
import { Shield, Trash2, UserPlus, Users, X } from "lucide-react";
import {
  addFamilyMemberAction,
  removeFamilyMemberAction,
} from "@/app/actions/vault";
import type { FamilyMember } from "@/lib/auth";

interface FamilyMembersModalProps {
  currentMember: FamilyMember;
  members: FamilyMember[];
  onClose: () => void;
  onMembersChange: (members: FamilyMember[]) => void;
  onNotify: (message: string) => void;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full rounded-xl border border-hairline bg-canvas px-3.5 text-base sm:text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none";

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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const res = await addFamilyMemberAction({ email, displayName, role });
    setSubmitting(false);

    if (res.error || !res.member) {
      setError(res.error ?? "לא ניתן להוסיף את המשתמש.");
      return;
    }

    onMembersChange([...members, res.member]);
    setEmail("");
    setDisplayName("");
    setRole("member");
    onNotify(`${res.member.displayName} נוסף למשפחה`);
  };

  const handleRemove = async (member: FamilyMember) => {
    setError(null);
    const res = await removeFamilyMemberAction(member.id);
    if (res.error) {
      setError(res.error);
      return;
    }
    onMembersChange(members.filter((m) => m.id !== member.id));
    onNotify(`${member.displayName} הוסר מהרשימה המאושרת`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-ink/40 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="family-members-title"
    >
      <div
        className="animate-sheet-up pb-safe flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0">
          <div className="flex justify-center pt-3 sm:hidden">
            <div className="h-1.5 w-10 rounded-full bg-hairline" />
          </div>
          <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <Users className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2
                  id="family-members-title"
                  className="text-base font-bold text-ink"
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
              onClick={onClose}
              aria-label="סגור"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-subtle text-ink-secondary hover:bg-hairline"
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
              return (
                <li
                  key={member.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-canvas px-4 py-3"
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

                  {!isSelf && (
                    <button
                      type="button"
                      onClick={() => handleRemove(member)}
                      aria-label={`הסר את ${member.displayName}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-card text-ink-muted border border-hairline hover:border-danger hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Add Member Form */}
          <form
            onSubmit={handleAdd}
            className="space-y-3 rounded-2xl border border-hairline bg-card p-4"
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
                <select
                  id="member-role"
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value as "member" | "admin")
                  }
                  className={INPUT_CLASS}
                >
                  <option value="member">חבר משפחה</option>
                  <option value="admin">מנהל משפחה</option>
                </select>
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
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="h-11 w-full rounded-xl bg-brand text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
            >
              {submitting ? "מוסיף..." : "אשר גישה לחשבון"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
