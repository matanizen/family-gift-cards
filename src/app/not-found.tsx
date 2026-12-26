import Link from "next/link";
import { Compass, Home } from "lucide-react";
import { PageShell } from "@/components/ui";

export default function NotFoundPage() {
  return (
    <PageShell size="md" centered>
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-control bg-brand-soft text-brand-text">
          <Compass className="h-7 w-7" />
        </div>
        <p className="font-mono text-xs font-bold tracking-widest text-brand-text">
          404
        </p>
        <h1 className="mt-1 text-xl type-title tracking-tight text-ink">
          העמוד שחיפשת לא נמצא
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          ייתכן שהקישור פג תוקף או שהכתובת שגויה. הכספת המשפחתית שלך ממתינה בדף
          הבית.
        </p>
        <div className="mt-6">
          <Link
            href="/"
            className="liquid-brand-btn inline-flex items-center justify-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold text-white"
          >
            <Home className="h-4 w-4" />
            <span>חזרה לכספת המשפחתית</span>
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
