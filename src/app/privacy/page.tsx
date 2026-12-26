import Link from "next/link";
import { ArrowRight, Lock, ShieldCheck } from "lucide-react";
import { glassButtonClassName, GlassPill, PageShell } from "@/components/ui";

export const metadata = {
  title: "מדיניות פרטיות",
  description: "איזה מידע הכספת המשפחתית שומרת, מי רואה אותו ולאן הוא נשלח.",
};

const SECTION_CLASS =
  "rounded-card border border-hairline/80 bg-card-solid shadow-card p-4";
const HEADING_CLASS = "text-base font-bold text-ink";
const LIST_CLASS = "mt-2 list-disc space-y-1.5 pr-5";

export default function PrivacyPolicyPage() {
  return (
    <PageShell size="lg" as="article" centered={false}>
      <div className="mb-6 flex items-center justify-between gap-3">
        <Link
          href="/"
          className={glassButtonClassName({
            variant: "secondary",
            size: "xs",
            className: "h-auto px-3.5 py-1.5",
          })}
        >
          <ArrowRight className="h-3.5 w-3.5" />
          <span>חזרה לכספת</span>
        </Link>
        <GlassPill variant="brand" size="xs" className="px-3 py-1">
          <ShieldCheck className="h-3.5 w-3.5" />
          עודכן: דצמבר 2026
        </GlassPill>
      </div>

      <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
        מדיניות פרטיות — הכספת המשפחתית
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
        דף זה מסביר איזה מידע נשמר באפליקציה, מי יכול לראות אותו, ולאילו
        ספקים הוא נשלח כחלק מהפעלת השירות.
      </p>

      <div className="mt-6 space-y-5 text-sm leading-relaxed text-ink-secondary">
        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>1. מפעיל וקשר</h2>
          <p className="mt-2">
            האפליקציה מופעלת על ידי מפעיל האפליקציה. נכון לעדכון האחרון של
            דף זה לא פורסמה כתובת דוא&quot;ל לפניות בנושאי פרטיות; כשתפורסם
            כתובת כזו, היא תופיע כאן.
          </p>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className="flex items-center gap-2 text-base font-bold text-ink">
            <Lock className="h-4 w-4 text-brand-text" />
            2. איזה מידע נשמר
          </h2>
          <ul className={LIST_CLASS}>
            <li>
              <strong className="text-ink">פרטי התחברות:</strong> כתובת
              הדוא&quot;ל והשם מחשבון ה-Google שלך, לצורך זיהוי ושיוך לכספת.
              האפליקציה לא מקבלת את סיסמת ה-Google שלך ולא גישה ל-Gmail.
            </li>
            <li>
              <strong className="text-ink">תוכן הכספת:</strong> שוברים,
              זיכויים ומסמכים שהזנת — כותרת, רשת או מנפיק, יתרה, תאריך
              תפוגה, תגיות, קודי שובר ו-PIN, מספרי קבלה או אסמכתא, הערות
              וקבצים מצורפים (תמונות ו-PDF).
            </li>
            <li>
              <strong className="text-ink">חברי משפחה והזמנות:</strong>{" "}
              שמות תצוגה, כתובות דוא&quot;ל והרשאות של חברי הכספת, וקישורי
              הזמנה שיצרת (הקישור עצמו נשמר כגיבוב בלבד).
            </li>
            <li>
              <strong className="text-ink">הגדרות שבחרת להפעיל:</strong>{" "}
              מנוי התראות למכשיר אם הפעלת התראות, וטוקנים אישיים לקיצור
              הדרך מהאייפון או לגישת קריאה של סוכן AI אם יצרת כאלה (הטוקן
              עצמו נשמר כגיבוב בלבד).
            </li>
            <li>
              <strong className="text-ink">נתוני שימוש תפעוליים:</strong>{" "}
              מונה סריקות יומי ונפח אחסון של הכספת, לצורך מכסות השימוש.
            </li>
          </ul>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>3. מי רואה את הכספת, והצפנה</h2>
          <ul className={LIST_CLASS}>
            <li>
              רק חברי המשפחה שהוזמנו לכספת יכולים לראות את תוכנה. לכל
              משפחה כספת נפרדת, ומשתמש מכספת אחת לא יכול לגשת לפריטים או
              לקבצים של כספת אחרת.
            </li>
            <li>
              <strong className="text-ink">במצב הרגיל השרת מפענח קודים.</strong>{" "}
              קודי שובר, קודי PIN, מספרי קבלה או אסמכתא והערות נשמרים
              מוצפנים במסד הנתונים, במפתח נפרד לכל כספת. אבל כדי להציג אותם
              לך ולחברי המשפחה, שרת האפליקציה מפענח אותם בזמן השימוש. כלומר
              במצב הרגיל זו אינה הצפנה מקצה לקצה: למפעיל האפליקציה יש
              יכולת טכנית לגשת לתוכן דרך השרת. כותרות, רשת, יתרות, תאריכי
              תפוגה ותגיות נשמרים במסד הנתונים כפי שהם, בלי הצפנת שדות.
              קבצים מצורפים נשמרים באחסון פרטי ומוגשים לחברי הכספת בלבד
              באמצעות קישורים זמניים.
            </li>
            <li>
              <strong className="text-ink">בהצפנה מקצה לקצה</strong> (אם
              מנהל הכספת הפעיל אותה) תוכן הפריטים והקבצים מוצפן בדפדפן
              לפני השליחה לשרת, והשרת לא יכול לפענח אותו. תאריך התפוגה של
              כל פריט נשאר גלוי לשרת כדי שתזכורות התפוגה יעבדו, בלי כותרת
              או קוד. אין למפעיל עותק של סיסמת הכספת או של מפתח השחזור;
              אם שניהם אבדו, אי אפשר לשחזר את התוכן המוצפן.
            </li>
          </ul>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>4. סריקה מתמונה</h2>
          <p className="mt-2">
            כשאתה מעלה תמונה או PDF לסריקה, או משתף קובץ דרך קיצור הדרך
            מהאייפון, הקובץ נשלח לעיבוד ב-Google Gemini כדי לחלץ ממנו את
            פרטי השובר או המסמך. אותו דבר חל על צילום מסך של יתרה בפאנל
            עדכון היתרה. קובץ PDF גדול נשמר קודם באופן זמני באחסון הפרטי
            ב-Supabase, נמחק לאחר הסריקה, וקבצים זמניים שנשארו נמחקים
            בניקוי תקופתי. קובץ גדול במיוחד עשוי להישלח באופן זמני גם
            לשירות הקבצים של Gemini ולהימחק משם לאחר העיבוד. בכספת עם
            הצפנה מקצה לקצה אין סריקה אוטומטית; סריקה ידנית שתבחר להפעיל
            שולחת את אותו קובץ ל-Gemini באותו אופן.
          </p>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>5. תזכורות תפוגה</h2>
          <p className="mt-2">
            תזכורות נשלחות לחברי הכספת 30, 7 ו-1 ימים לפני תפוגה. מייל
            התזכורת נשלח דרך Resend לכתובות הדוא&quot;ל של חברי הכספת,
            ובמצב הרגיל כולל את כותרת הפריט, הרשת, היתרה ותאריך התפוגה.
            בכספת עם הצפנה מקצה לקצה המייל מציין רק שפריט מוצפן מתקרב
            לתפוגה, בלי פרטים. התראות למכשיר נשלחות דרך שירות ההתראות של
            הדפדפן או מערכת ההפעלה שלך, עם תוכן דומה.
          </p>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>6. ספקים שמעבדים מידע עבור השירות</h2>
          <ul className={LIST_CLASS}>
            <li>
              <strong className="text-ink">Supabase</strong> — מסד הנתונים,
              ההתחברות ואחסון הקבצים הפרטי.
            </li>
            <li>
              <strong className="text-ink">Vercel</strong> — אירוח
              האפליקציה והשרת. בפריסת הייצור פעילים גם Vercel Analytics
              ו-Speed Insights, שמודדים צפיות בדפים וביצועי טעינה; לא
              נשלחים אליהם קודי שובר או תוכן כספת.
            </li>
            <li>
              <strong className="text-ink">Google</strong> — התחברות עם
              חשבון Google, ועיבוד סריקות מתמונה ב-Gemini כמתואר למעלה.
            </li>
            <li>
              <strong className="text-ink">Resend</strong> — שליחת מיילי
              תזכורת התפוגה.
            </li>
            <li>
              <strong className="text-ink">שירות ההתראות של המכשיר</strong>{" "}
              (למשל Apple או Google, לפי המכשיר והדפדפן) — העברת התראות
              התפוגה למכשיר שבחרת.
            </li>
          </ul>
          <p className="mt-2">
            המידע לא נמכר ולא משמש לפרסום.
          </p>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>7. מידע שנשמר במכשיר שלך</h2>
          <p className="mt-2">
            כדי להציג קודים וברקודים גם בלי חיבור לאינטרנט, עותק של פרטי
            הכספת נשמר בדפדפן שלך (IndexedDB), בנפרד לכל כספת. בכספת עם
            הצפנה מקצה לקצה העותק המקומי נשמר מוצפן, ואם בחרת לזכור את
            המפתח במכשיר הוא נשמר בדפדפן בלבד. בנוסף נשמרת במכשיר העדפת
            ערכת הנושא (בהיר או כהה) וקובצי התחברות של הדפדפן.
          </p>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>8. ייצוא, עזיבה ומחיקה</h2>
          <ul className={LIST_CLASS}>
            <li>
              אפשר לייצא את תוכן הכספת לקובץ CSV או JSON מתוך &quot;הגדרות
              וגיבוי&quot;. קובץ הייצוא כולל קודים כפי שהם — שמור אותו
              במקום בטוח.
            </li>
            <li>אפשר לעזוב כספת בכל עת מתוך &quot;הגדרות וגיבוי&quot;.</li>
            <li>
              מנהל כספת יכול למחוק את הכספת וכל הנתונים שלה לצמיתות, וכל
              משתמש יכול למחוק את החשבון האישי שלו. המחיקה מסירה את
              הפריטים, הקבצים, החברויות וקישורי ההזמנה מהשרת ומהאחסון
              הפרטי. עותקים בגיבויי הספקים שלמעלה עשויים להישמר זמן מוגבל
              נוסף לפי מדיניות הגיבוי שלהם, ואינם נגישים דרך האפליקציה.
            </li>
          </ul>
        </section>

        <section className={SECTION_CLASS}>
          <h2 className={HEADING_CLASS}>9. שינויים במדיניות</h2>
          <p className="mt-2">
            אם המדיניות תשתנה, הנוסח המעודכן יופיע בדף זה עם תאריך העדכון.
          </p>
        </section>
      </div>

      <footer className="mt-6 flex items-center justify-between border-t border-hairline/70 pt-4 text-xs text-ink-muted">
        <Link href="/terms" className="font-semibold text-brand-text hover:underline">
          מעבר לתנאי השימוש
        </Link>
        <Link href="/login" className="hover:text-ink hover:underline">
          דף ההתחברות
        </Link>
      </footer>
    </PageShell>
  );
}
