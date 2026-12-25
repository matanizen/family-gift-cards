"use client";

import { useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  createMcpReadTokenAction,
  listMcpReadTokensAction,
  revokeMcpReadTokenAction,
  type McpReadTokenSummary,
} from "@/app/actions/mcp-bridge";
import { AlertBanner, GlassButton } from "@/components/ui";

interface McpBridgeCardProps {
  householdId: string;
  encryptionMode: "standard" | "e2ee";
  appOrigin: string;
  onNotify: (message: string) => void;
}

export function McpBridgeCard({
  householdId,
  encryptionMode,
  appOrigin,
  onNotify,
}: McpBridgeCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [loadedHouseholdId, setLoadedHouseholdId] = useState<string | null>(
    null
  );
  const [tokens, setTokens] = useState<McpReadTokenSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [label, setLabel] = useState("AI Chief of Staff (MCP)");
  const [newRawSecret, setNewRawSecret] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"token" | "url" | null>(null);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bridgeBaseUrl = `${appOrigin.replace(/\/+$/, "")}/api/mcp-bridge`;

  const handleToggleExpanded = async () => {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    if (!nextExpanded) return;
    setNowMs(Date.now());
    if (loadedHouseholdId === householdId) return;

    setLoading(true);
    setError(null);
    try {
      const res = await listMcpReadTokensAction();
      if (res.migrationRequired) {
        setMigrationRequired(true);
        setTokens([]);
        return;
      }
      if (res.error) {
        setError(res.error);
        return;
      }
      setMigrationRequired(false);
      setTokens(res.tokens ?? []);
      setLoadedHouseholdId(householdId);
    } catch {
      setError("טעינת טוקני ה-MCP נכשלה.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (value: string, kind: "token" | "url") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(kind);
      onNotify(
        kind === "token"
          ? "טוקן הקריאה ל-MCP הועתק ללוח"
          : "כתובת ה-API הועתקה ללוח"
      );
      window.setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      onNotify("לא ניתן להעתיק אוטומטית — סמן והעתק ידנית");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    setNewRawSecret(null);
    try {
      const res = await createMcpReadTokenAction(label, householdId);
      if (res.migrationRequired) {
        setMigrationRequired(true);
      }
      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.token) {
        setTokens((prev) => [res.token!, ...prev]);
      }
      if (res.rawSecret) {
        setNewRawSecret(res.rawSecret);
        onNotify("נוצר טוקן קריאה חדש ל-MCP — העתק אותו כעת!");
      }
    } catch {
      setError("יצירת טוקן ה-MCP נכשלה. נסה שוב.");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    if (revokingId) return;
    setRevokingId(tokenId);
    setError(null);
    try {
      const res = await revokeMcpReadTokenAction(tokenId, householdId);
      if (res.error) {
        setError(res.error);
        return;
      }
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
      onNotify("טוקן ה-MCP בוטל בהצלחה");
    } catch {
      setError("ביטול הטוקן נכשל.");
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <section
      id="settings-mcp-bridge-card"
      className="rounded-card border border-hairline/80 bg-card-solid shadow-card"
    >
      <button
        id="settings-mcp-bridge-toggle"
        type="button"
        aria-expanded={expanded}
        onClick={() => void handleToggleExpanded()}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-right transition-colors duration-fast ease-house hover:bg-brand-soft/35 rounded-card"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Bot className="h-4.5 w-4.5 shrink-0 text-brand-text" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-ink">
              גישת קריאה לסוכני AI (MCP Bridge)
            </div>
            <div className="text-caption text-ink-muted">
              טוקן קריאה בלבד לחיבור Chief of Staff — ללא חשיפת קודי שובר ו-PIN
            </div>
          </div>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-fast ease-house duration-base ease-house ${
            expanded ? "rotate-180 text-brand-text" : ""
          }`}
        />
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-hairline/70 px-4 py-3.5">
          <div className="flex items-start gap-2 rounded-control bg-brand-soft/35 p-3 text-caption leading-relaxed text-ink-secondary">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-text" />
            <div>
              טוקנים אלו מאפשרים <strong className="text-ink">קריאה בלבד</strong>{" "}
              למשך 90 יום (סיכום יתרות, חיפוש ופרטי פריט) עבור הכספת הנוכחית.
              קודי שובר, קודי PIN, הערות חופשיות, נתיבי קישורי מימוש וקבצים
              מצורפים <strong className="text-ink">מוסתרים תמיד</strong> ולא
              נשלחים למודל ה-AI.
            </div>
          </div>

          {encryptionMode === "e2ee" && (
            <AlertBanner variant="warning">
              כספת זו פועלת במצב Zero-Knowledge E2EE — פריטים מוצפנים מקצה לקצה
              אינם מפוענחים בשרת ויוחזרו כמוסתרים ללא קבצים, תאריכים או פרטים.
            </AlertBanner>
          )}

          {migrationRequired && (
            <AlertBanner variant="warning">
              יש להריץ את המיגרציה{" "}
              <code dir="ltr" className="font-mono">
                010_mcp_read_tokens.sql
              </code>{" "}
              ב-Supabase SQL Editor לפני יצירת טוקן קריאה ל-MCP.
            </AlertBanner>
          )}

          {error && <AlertBanner variant="error">{error}</AlertBanner>}

          {/* Base URL Reference */}
          <div className="flex items-center justify-between gap-2 rounded-control border border-hairline/80 bg-subtle/60 px-3 py-2">
            <div className="min-w-0">
              <div className="text-caption font-medium text-ink-muted">
                MCP Bridge Base URL
              </div>
              <div
                dir="ltr"
                className="truncate font-mono text-caption text-ink"
              >
                {bridgeBaseUrl}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy(bridgeBaseUrl, "url")}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-hairline bg-card px-2.5 py-1 text-caption font-semibold text-ink-secondary hover:border-brand hover:text-brand-text"
            >
              {copiedKey === "url" ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copiedKey === "url" ? "הועתק" : "העתק"}</span>
            </button>
          </div>

          {/* One-Time Revealed Secret */}
          {newRawSecret && (
            <div
              id="mcp-bridge-new-secret-box"
              className="space-y-2 rounded-control border border-emerald-500/40 bg-emerald-500/10 p-3"
            >
              <div className="text-caption font-bold text-emerald-700 dark:text-emerald-300">
                הטוקן נוצר! העתק ושמור אותו עכשיו (לא יוצג שוב):
              </div>
              <div
                dir="ltr"
                className="select-all break-all rounded-control bg-card/90 px-2.5 py-2 font-mono text-xs font-semibold text-ink"
              >
                {newRawSecret}
              </div>
              <GlassButton
                id="mcp-bridge-copy-secret"
                type="button"
                variant="brand"
                size="sm"
                fullWidth
                onClick={() => handleCopy(newRawSecret, "token")}
                icon={
                  copiedKey === "token" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
              >
                {copiedKey === "token" ? "הועתק ללוח!" : "העתק Bearer Token"}
              </GlassButton>
            </div>
          )}

          {/* Create Token Form */}
          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <input
              id="mcp-bridge-label-input"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={60}
              placeholder="שם הטוקן (למשל AI Chief of Staff)"
              className="block h-10 min-w-0 flex-1 appearance-none rounded-control border border-hairline bg-card/90 px-3 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card sm:text-xs"
            />
            <GlassButton
              id="mcp-bridge-create-button"
              type="submit"
              variant="brand"
              size="sm"
              loading={creating}
              disabled={creating || migrationRequired}
              icon={<Plus className="h-3.5 w-3.5" />}
            >
              צור טוקן
            </GlassButton>
          </form>

          {/* Existing Tokens List */}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-2 text-xs text-ink-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>טוען טוקנים...</span>
            </div>
          ) : tokens.length > 0 ? (
            <div className="space-y-1.5">
              {tokens.map((tok) => {
                const isExpired =
                  nowMs > 0 &&
                  tok.expiresAt !== null &&
                  Date.parse(tok.expiresAt) <= nowMs;
                return (
                  <div
                    key={tok.id}
                    className="flex items-center justify-between gap-2 rounded-control border border-hairline/70 bg-card/80 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-ink">
                        <KeyRound className="h-3.5 w-3.5 shrink-0 text-brand-text" />
                        <span className="truncate">{tok.label}</span>
                        {isExpired && (
                          <span className="shrink-0 rounded-full bg-danger-soft px-2 py-0.5 text-caption font-bold text-danger">
                            פג תוקף
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-ink-muted">
                        <span dir="ltr" className="font-mono">
                          {tok.tokenPrefix}
                        </span>
                        <span>
                          {tok.lastUsedAt
                            ? `שימוש אחרון: ${new Date(tok.lastUsedAt).toLocaleDateString("he-IL")}`
                            : "טרם נעשה שימוש"}
                        </span>
                        {tok.expiresAt && !isExpired && (
                          <span>
                            בתוקף עד{" "}
                            {new Date(tok.expiresAt).toLocaleDateString(
                              "he-IL"
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={revokingId === tok.id}
                      onClick={() => handleRevoke(tok.id)}
                      aria-label={`בטל טוקן ${tok.label}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors duration-fast ease-house hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                    >
                      {revokingId === tok.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            !migrationRequired && (
              <p className="text-center text-caption text-ink-muted">
                עדיין לא נוצרו טוקני קריאה ל-MCP עבור הכספת הזו.
              </p>
            )
          )}
        </div>
      )}
    </section>
  );
}
