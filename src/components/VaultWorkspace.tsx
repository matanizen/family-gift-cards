"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  FileText,
  Gift,
  Home,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { AddItemModal } from "@/components/AddItemModal";
import { ItemDetailSheet } from "@/components/ItemDetailSheet";
import { VaultItemCard } from "@/components/VaultItemCard";
import {
  DOCUMENT_CATEGORIES,
  formatMoney,
  getDaysUntilExpiry,
  getLocalTodayIso,
  isBalanceItem,
  type DocumentCategory,
  type VaultItem,
  type VaultItemType,
} from "@/types/vault";

type NavTab = "home" | "vouchers" | "documents";
type VoucherFilter = "all" | "gift_card" | "store_credit" | "used";

interface VaultWorkspaceProps {
  initialItems: VaultItem[];
}

const subscribeNoop = () => () => {};
const getServerTodaySnapshot = () => null;

export function VaultWorkspace({ initialItems }: VaultWorkspaceProps) {
  const [items, setItems] = useState<VaultItem[]>(initialItems);
  // React 19 + Next.js 16 pattern: return null during static prerender, then
  // seamlessly read the user's real local calendar date on the client.
  const todayIso = useSyncExternalStore(
    subscribeNoop,
    getLocalTodayIso,
    getServerTodaySnapshot
  );
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [searchQuery, setSearchQuery] = useState("");
  const [voucherFilter, setVoucherFilter] = useState<VoucherFilter>("all");
  const [docCategoryFilter, setDocCategoryFilter] = useState<
    DocumentCategory | "הכל"
  >("הכל");

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const showToast = (message: string) => {
    setToastMessage(message);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === message ? null : prev));
    }, 2400);
  };

  // Aggregate summary metrics for the Family Wallet Hero
  const summary = useMemo(() => {
    let totalBalanceIls = 0;
    let activeVouchersCount = 0;
    let documentsCount = 0;
    const expiringSoon: VaultItem[] = [];

    for (const item of items) {
      if (item.itemType === "document") {
        if (item.status === "active") documentsCount += 1;
      } else if (item.status === "active") {
        activeVouchersCount += 1;
        if (item.metadata.currency === "ILS") {
          totalBalanceIls += item.metadata.remainingBalance;
        }
      }

      if (item.status === "active") {
        const days = getDaysUntilExpiry(item.expiresAt, todayIso);
        if (days !== null && days >= 0 && days <= 30) {
          expiringSoon.push(item);
        }
      }
    }

    expiringSoon.sort((a, b) =>
      (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999")
    );

    return {
      totalBalanceIls,
      activeVouchersCount,
      documentsCount,
      expiringSoon,
    };
  }, [items, todayIso]);

  // Filtered list based on active navigation tab, sub-filters, and global search
  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return items.filter((item) => {
      // Tab filtering (skipped when searching so global search always finds anything)
      if (!query) {
        if (activeTab === "home") {
          if (item.status !== "active") return false;
        } else if (activeTab === "vouchers") {
          if (!isBalanceItem(item)) return false;
          if (voucherFilter === "used") {
            if (item.status !== "used") return false;
          } else {
            if (item.status === "used" || item.status === "archived") {
              return false;
            }
            if (voucherFilter !== "all" && item.itemType !== voucherFilter) {
              return false;
            }
          }
        } else if (activeTab === "documents") {
          if (item.itemType !== "document") return false;
          if (
            docCategoryFilter !== "הכל" &&
            item.metadata.documentCategory !== docCategoryFilter
          ) {
            return false;
          }
        }
      }

      if (!query) return true;

      const searchable = [
        item.title,
        item.merchantOrIssuer,
        item.notes ?? "",
        ...item.tags,
        item.itemType === "document"
          ? `${item.metadata.documentCategory} ${item.metadata.referenceNumber ?? ""}`
          : item.metadata.cardCode ?? "",
      ]
        .join(" ")
        .toLowerCase();

      return searchable.includes(query);
    });
  }, [items, activeTab, voucherFilter, docCategoryFilter, searchQuery]);

  const handleCopyCode = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      showToast("הקוד הועתק ללוח");
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      showToast("לא ניתן להעתיק אוטומטית בדפדפן זה");
    }
  };

  const handleDeductBalance = (id: string, amountSpent: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id || !isBalanceItem(item)) return item;
        const nextBalance = Math.max(
          0,
          Number((item.metadata.remainingBalance - amountSpent).toFixed(2))
        );
        return {
          ...item,
          status: nextBalance === 0 ? "used" : item.status,
          metadata: {
            ...item.metadata,
            remainingBalance: nextBalance,
          },
        };
      })
    );
    showToast("היתרה עודכנה");
  };

  const handleToggleUsed = (id: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id || !isBalanceItem(item)) return item;
        const nextUsed = item.status !== "used";
        return {
          ...item,
          status: nextUsed ? "used" : "active",
          metadata: {
            ...item.metadata,
            remainingBalance: nextUsed
              ? 0
              : item.metadata.remainingBalance > 0
                ? item.metadata.remainingBalance
                : item.metadata.originalAmount,
          },
        };
      })
    );
    showToast("הסטטוס עודכן");
  };

  const handleDelete = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setSelectedItemId(null);
    showToast("הפריט הוסר");
  };

  const handleAddItem = (newItem: VaultItem) => {
    setItems((prev) => [newItem, ...prev]);
    showToast("נוסף לכספת המשפחתית");
  };

  /**
   * Because tab navigation happens via client state on the same route, the browser
   * preserves scroll position automatically. Resetting scroll to top here mimics
   * native iOS tab navigation (instant on tab switch, smooth on re-tapping active tab).
   */
  const handleNavigateTab = (id: NavTab) => {
    const isSameTab = activeTab === id && !searchQuery;
    setActiveTab(id);
    setSearchQuery("");
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: isSameTab ? "smooth" : "instant",
    });
  };

  const defaultAddType: VaultItemType =
    activeTab === "documents" ? "document" : "gift_card";

  const navItems: { id: NavTab; label: string; icon: typeof Home }[] = [
    { id: "home", label: "ראשי", icon: Home },
    { id: "vouchers", label: "שוברים וזיכויים", icon: Gift },
    { id: "documents", label: "מסמכים", icon: FileText },
  ];

  return (
    <div className="min-h-dvh bg-canvas text-ink lg:flex">
      {/* Desktop Right-Side Navigation Rail (RTL) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-68 lg:shrink-0 lg:flex-col lg:justify-between lg:border-l lg:border-hairline lg:bg-card lg:p-6">
        <div>
          <div className="flex items-center gap-3">
            <Image
              src="/icons/icon-192.png"
              alt="הכספת המשפחתית"
              width={42}
              height={42}
              className="rounded-xl shadow-xs"
            />
            <div>
              <div className="text-base font-bold tracking-tight text-ink">
                הכספת המשפחתית
              </div>
              <div className="text-xs text-ink-muted">שוברים ומסמכים במקום אחד</div>
            </div>
          </div>

          <button
            id="desktop-add-button"
            type="button"
            onClick={() => setIsAddOpen(true)}
            className="mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand text-sm font-semibold text-white shadow-xs transition-colors hover:bg-brand-hover"
          >
            <Plus className="h-4 w-4" />
            הוספה חדשה
          </button>

          <nav aria-label="ניווט ראשי" className="mt-6 space-y-1">
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id && !searchQuery;
              return (
                <button
                  key={id}
                  id={`desktop-nav-${id}`}
                  type="button"
                  onClick={() => handleNavigateTab(id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-brand-soft text-brand font-semibold"
                      : "text-ink-secondary hover:bg-subtle hover:text-ink"
                  }`}
                >
                  <Icon className="h-4.5 w-4.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Phase 1 Status Card */}
        <div className="rounded-2xl border border-hairline bg-canvas p-3.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-brand">
            <ShieldCheck className="h-4 w-4" />
            שלב 1 — תצוגת דמו מקומית
          </div>
          <p className="mt-1.5 leading-relaxed text-ink-secondary">
            בשלב הבא נחבר התחברות Google ואחסון מוצפן ב-Supabase למשפחה בלבד.
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Sticky Frosted Header */}
        <header className="glass-bar pt-safe sticky top-0 z-30 border-b border-hairline px-4 py-3 lg:px-8 lg:py-4">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 lg:hidden">
              <Image
                src="/icons/icon-192.png"
                alt="הכספת המשפחתית"
                width={34}
                height={34}
                className="rounded-xl shadow-xs"
              />
              <div>
                <h1 className="text-base font-bold leading-tight text-ink">
                  הכספת המשפחתית
                </h1>
                <p className="text-[11px] text-ink-muted">תצוגת שלב 1</p>
              </div>
            </div>

            <div className="hidden lg:block">
              <h1 className="text-xl font-bold tracking-tight text-ink">
                {searchQuery
                  ? "תוצאות חיפוש"
                  : activeTab === "home"
                    ? "סקירה כללית"
                    : activeTab === "vouchers"
                      ? "שוברי מתנה וזיכויים"
                      : "מסמכים חשובים"}
              </h1>
            </div>

            {/* Global Search Bar */}
            <div className="relative flex-1 max-w-xs sm:max-w-sm">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                id="global-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש בכספת..."
                className="h-10 w-full rounded-xl border border-hairline bg-subtle/70 pr-9 pl-8 text-sm text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="נקה חיפוש"
                  onClick={() => setSearchQuery("")}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 pb-28 pt-5 lg:px-8 lg:pb-12 lg:pt-7">
          {/* Wallet Summary Hero (Home Tab) */}
          {activeTab === "home" && !searchQuery && (
            <section
              aria-label="סיכום יתרות"
              className="mb-6 overflow-hidden rounded-3xl bg-brand p-5 text-white shadow-md sm:p-6"
            >
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                  <p className="text-xs font-medium text-white/75">
                    יתרת שוברים וזיכויים זמינה
                  </p>
                  <div className="mt-1 text-4xl font-bold tracking-tight tabular-nums">
                    {formatMoney(summary.totalBalanceIls, "ILS")}
                  </div>
                </div>

                <div className="flex items-center gap-5 text-sm">
                  <div>
                    <div className="text-lg font-bold tabular-nums">
                      {summary.activeVouchersCount}
                    </div>
                    <div className="text-xs text-white/75">שוברים פעילים</div>
                  </div>
                  <div className="h-8 w-px bg-white/20" />
                  <div>
                    <div className="text-lg font-bold tabular-nums">
                      {summary.documentsCount}
                    </div>
                    <div className="text-xs text-white/75">מסמכים שמורים</div>
                  </div>
                </div>
              </div>

              {/* Expiring Soon Alert Strip */}
              {summary.expiringSoon.length > 0 && (
                <button
                  id="expiring-soon-banner"
                  type="button"
                  onClick={() => setSelectedItemId(summary.expiringSoon[0].id)}
                  className="mt-5 flex w-full items-center justify-between gap-3 rounded-2xl bg-white/12 px-4 py-3 text-right text-xs transition-colors hover:bg-white/18"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#F3C87D]" />
                    <span className="truncate font-medium">
                      {summary.expiringSoon.length === 1
                        ? `פג תוקף בקרוב: ${summary.expiringSoon[0].title}`
                        : `${summary.expiringSoon.length} פריטים שפג תוקפם ב-30 הימים הקרובים (הקרוב ביותר: ${summary.expiringSoon[0].title})`}
                    </span>
                  </div>
                  <span className="shrink-0 font-semibold text-[#F3C87D]">
                    לפרטים
                  </span>
                </button>
              )}
            </section>
          )}

          {/* Contextual Sub-Filters */}
          {!searchQuery && activeTab === "vouchers" && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "all", label: "הכל (פעיל)" },
                  { id: "gift_card", label: "שוברי מתנה" },
                  { id: "store_credit", label: "זיכויים" },
                  { id: "used", label: "נוצלו" },
                ] as { id: VoucherFilter; label: string }[]
              ).map((pill) => {
                const active = voucherFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    id={`voucher-filter-${pill.id}`}
                    type="button"
                    onClick={() => setVoucherFilter(pill.id)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-brand text-white"
                        : "border border-hairline bg-card text-ink-secondary hover:border-border-strong"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          )}

          {!searchQuery && activeTab === "documents" && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              {(["הכל", ...DOCUMENT_CATEGORIES] as const).map((cat) => {
                const active = docCategoryFilter === cat;
                return (
                  <button
                    key={cat}
                    id={`doc-filter-${cat}`}
                    type="button"
                    onClick={() => setDocCategoryFilter(cat)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-brand text-white"
                        : "border border-hairline bg-card text-ink-secondary hover:border-border-strong"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}

          {/* Section Heading */}
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink-secondary">
              {searchQuery
                ? `נמצאו ${visibleItems.length} תוצאות`
                : activeTab === "home"
                  ? "פריטים פעילים בכספת"
                  : activeTab === "vouchers"
                    ? "שוברים וזיכויים"
                    : "מסמכים חשובים"}
            </h2>
            <span className="text-xs text-ink-muted tabular-nums">
              {visibleItems.length} פריטים
            </span>
          </div>

          {/* Vault Items Grid */}
          {visibleItems.length > 0 ? (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {visibleItems.map((item) => (
                <VaultItemCard
                  key={item.id}
                  item={item}
                  todayIso={todayIso}
                  copiedItemId={copiedId}
                  onSelect={(clicked) => setSelectedItemId(clicked.id)}
                  onCopyCode={handleCopyCode}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-border-strong bg-card/70 px-6 py-12 text-center">
              <p className="text-sm font-semibold text-ink">
                לא נמצאו פריטים להצגה
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                נסה לשנות את הסינון או הוסף פריט חדש לכספת המשפחתית.
              </p>
              <button
                type="button"
                onClick={() => setIsAddOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
              >
                <Plus className="h-4 w-4" />
                הוסף פריט חדש
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Mobile iOS-Style Frosted Bottom Tab Bar */}
      <nav
        aria-label="ניווט תחתון"
        className="glass-bar pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-hairline lg:hidden"
      >
        <div className="mx-auto flex h-16 max-w-md items-center justify-around px-2">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id && !searchQuery;
            return (
              <button
                key={id}
                id={`mobile-nav-${id}`}
                type="button"
                onClick={() => handleNavigateTab(id)}
                className={`flex flex-col items-center justify-center gap-1 px-3 py-1.5 text-[11px] font-medium transition-colors ${
                  active ? "text-brand font-semibold" : "text-ink-muted"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
              </button>
            );
          })}

          <button
            id="mobile-add-button"
            type="button"
            onClick={() => setIsAddOpen(true)}
            aria-label="הוספה חדשה"
            className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand text-white shadow-md transition-transform active:scale-95"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>
      </nav>

      {/* Modals & Sheets */}
      {selectedItem && (
        <ItemDetailSheet
          item={selectedItem}
          todayIso={todayIso}
          copiedItemId={copiedId}
          onClose={() => setSelectedItemId(null)}
          onCopyCode={handleCopyCode}
          onDeductBalance={handleDeductBalance}
          onToggleUsed={handleToggleUsed}
          onDelete={handleDelete}
        />
      )}

      {isAddOpen && (
        <AddItemModal
          defaultType={defaultAddType}
          onClose={() => setIsAddOpen(false)}
          onAdd={handleAddItem}
        />
      )}

      {/* Subtle Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-22 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-xs font-medium text-white shadow-lg lg:bottom-6"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
