import Link from "next/link";
import { ArrowRight, Lock, ShieldCheck } from "lucide-react";

export const metadata = {
  title: "מדיניות פרטיות",
  description:
    "כיצד הכספת המשפחתית שומרת, מצפינה ומבודדת את המידע המשפחתי שלך.",
};

export default function PrivacyPolicyPage() {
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
            <ShieldCheck className="h-3.5 w-3.5" />
            עודכן: דצמבר 2026
          </span>
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          מדיניות פרטיות — הכספת המשפחתית
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          הכספת המשפחתית נבנתה מראש לניהול פרטי ומאובטח של שוברי מתנה, זיכויים
          ומסמכים משפחתיים. מדיניות זו מסבירה בשפה פשוטה ושקופה איזה מידע נשמר
          ואיך אנו מגינים עליו.
        </p>

        <div className="mt-6 space-y-5 text-sm leading-relaxed text-ink-secondary">
          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink">
              <Lock className="h-4 w-4 text-brand" />
              1. איזה מידע אנחנו אוספים
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pr-5">
              <li>
                <strong className="text-ink">פרטי התחברות (Google OAuth):</strong>{" "}
                כתובת הדוא&quot;ל ושם התצוגה שלך לצורך זיהוי ושיוך לכספת המשפחתית.
                איננו מקבלים גישה לסיסמת ה-Google שלך או להודעות ה-Gmail שלך.
              </li>
              <li>
                <strong className="text-ink">תוכן הכספת שלך:</strong> פרטי
                שוברים, זיכויים, יתרות, הערות וקבצים מצורפים (תמונות ו-PDF) שאתה
                או בני משפחתך מעלים ביוזמתכם.
              </li>
              <li>
                <strong className="text-ink">התראות וקיצורי דרך (אופציונלי):</strong>{" "}
                מנוי Web Push אם בחרת להפעיל תזכורות תפוגה, וטוקן אישי מוצפן
                בגיבוב{" "}
                <span dir="ltr" className="whitespace-nowrap">
                  (SHA-256)
                </span>{" "}
                אם הגדרת את קיצור השיתוף באייפון.
              </li>
            </ul>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              2. בידוד מלא בין משפחות והצפנת נתונים
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pr-5">
              <li>
                <strong className="text-ink">בידוד קשיח (Row-Level Security):</strong>{" "}
                כל משפחה מקבלת כספת נפרדת לחלוטין במסד הנתונים ובאחסון הקבצים
                הפרטי. משתמש ממשפחה אחת אינו יכול לקרוא, לחפש או לגשת לקבצים של
                משפחה אחרת.
              </li>
              <li>
                <strong className="text-ink">הצפנת מעטפה AES-256-GCM:</strong>{" "}
                פרטים רגישים כגון קודי שובר, קודי PIN, מספרי קבלה/אסמכתא והערות
                מוצפנים בשכבת האפליקציה עם מפתח ייעודי לכל משפחה לפני שמירתם
                במסד הנתונים.
              </li>
              <li>
                <strong className="text-ink">אחסון קבצים פרטי:</strong> תמונות
                ומסמכים נשמרים ב-Bucket פרטי ומוגשים רק באמצעות קישורים חתומים
                זמניים למורשים בכספת.
              </li>
            </ul>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              3. סריקה חכמה עם בינה מלאכותית (Gemini AI)
            </h2>
            <p className="mt-2">
              כאשר אתה בוחר להעלות תמונה או PDF לסריקה אוטומטית (או לשתף באמצעות
              קיצור הדרך באייפון), הקובץ מועבר לעיבוד זמני דרך Google Gemini API
              בלבד כדי לחלץ את פרטי השובר (סכום, קוד, תוקף ורשת). אנו לא מוכרים
              את המידע שלך ולא משתפים אותו עם גורמי פרסום.
            </p>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              4. מצב לא מקוון (Offline) וגיבוי מקומי
            </h2>
            <p className="mt-2">
              כדי שתוכל להציג ברקודים וקודים גם בקניונים ללא קליטה, עותק מקומי
              של פרטי הכספת נשמר בדפדפן שלך (IndexedDB) בנפרד לכל משפחה. ניתן
              לייצא את כל נתוניך בכל עת לקובץ CSV או JSON מתוך &quot;הגדרות
              וגיבוי&quot;.
            </p>
          </section>

          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h2 className="text-base font-bold text-ink">
              5. שליטה מלאה ומחיקת נתונים לצמיתות
            </h2>
            <p className="mt-2">
              באפשרותך לעזוב כספת בכל עת, וכן מנהל המשפחה יכול לבחור מתוך
              &quot;הגדרות וגיבוי&quot; ב-
              <strong className="text-ink">
                &quot;מחק כספת וכל הנתונים לצמיתות&quot;
              </strong>{" "}
              — פעולה המוחקת מיידית את כל הפריטים, הקבצים המצורפים, חברי המשפחה
              וקישורי ההזמנה מהשרת ומהאחסון הפרטי.
            </p>
          </section>
        </div>

        <footer className="mt-6 flex items-center justify-between border-t border-hairline/70 pt-4 text-xs text-ink-muted">
          <Link href="/terms" className="font-semibold text-brand hover:underline">
            מעבר לתנאי השימוש
          </Link>
          <Link href="/login" className="hover:text-ink hover:underline">
            דף ההתחברות
          </Link>
        </footer>
      </article>
    </main>
  );
}
