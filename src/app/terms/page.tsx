import Link from "next/link";
import { ArrowRight, FileText } from "lucide-react";

export const metadata = {
  title: "תנאי שימוש",
  description: "תנאי השימוש של אפליקציית הכספת המשפחתית.",
};

export default function TermsOfServicePage() {
  return (
    <main className="pt-safe pb-safe min-h-dvh px-4 py-8 sm:py-12">
      <article className="liquid-glass mx-auto max-w-2xl rounded-[32px] p-6 sm:p-8">
        <div className="mb-6 flex items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full bg-subtle/85 px-3.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-hairline hover:text-ink"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>חזרה לכספת</span>
          </Link>
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-[11px] font-semibold text-brand">
            <FileText className="h-3.5 w-3.5" />
            עודכן: דצמבר 2026
          </span>
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          תנאי שימוש — הכספת המשפחתית
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          השימוש באפליקציית &quot;הכספת המשפחתית&quot; כפוף לתנאים הוגנים ופשוטים
          אלו.
        </p>

        <div className="mt-6 space-y-5 text-sm leading-relaxed text-ink-secondary">
          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">1. מטרת השירות</h2>
            <p className="mt-2">
              השירות מיועד לשימוש אישי ומשפחתי לארגון ומעקב אחר שוברי מתנה,
              זיכויים ומסמכים חשובים. השירות ניתן לשימוש כמות שהוא (As-Is) ללא
              התחייבות לזמינות רציפה של 100%.
            </p>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              2. אחריות על המידע, השוברים והגיבויים
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pr-5">
              <li>
                אתה ובני משפחתך אחראים לוודא את דיוק הקודים, היתרות ותאריכי
                התפוגה — כולל לאחר סריקה אוטומטית באמצעות AI.
              </li>
              <li>
                השירות אינו מנפיק שוברים ואינו צד לעסקה מול הרשתות המנפיקות.
              </li>
              <li>
                מומלץ לשמור גיבוי מקומי מדי פעם באמצעות כפתור &quot;גיבוי מלא
                (JSON)&quot; שבהגדרות.
              </li>
            </ul>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              3. הזמנת בני משפחה ואבטחת גישה
            </h2>
            <p className="mt-2">
              מנהל הכספת אחראי על ניהול רשימת בני המשפחה המאושרים ועל שמירת
              קישורי ההזמנה בסודיות. ניתן לבטל קישור הזמנה פעיל או להסיר חבר
              משפחה בכל עת מתוך &quot;ניהול משפחה&quot;.
            </p>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              4. שימוש הוגן ומכסות
            </h2>
            <p className="mt-2">
              כדי לאפשר שירות מהיר ויציב לכלל המשפחות, חלות מכסות שימוש הוגנות
              על סריקות AI יומיות ונפח אחסון לכל כספת. חל איסור להשתמש בשירות
              לפעילות אוטומטית זדונית, סריקה מסחרית או העלאת תוכן בלתי חוקי.
            </p>
          </section>
        </div>

        <footer className="mt-6 flex items-center justify-between border-t border-hairline/70 pt-4 text-xs text-ink-muted">
          <Link
            href="/privacy"
            className="font-semibold text-brand hover:underline"
          >
            מעבר למדיניות הפרטיות
          </Link>
          <Link href="/login" className="hover:text-ink hover:underline">
            דף ההתחברות
          </Link>
        </footer>
      </article>
    </main>
  );
}
