import { isSafeHttpUrl } from "@/types/vault";

export interface BrandBalancePreset {
  id: string;
  displayName: string;
  balanceCheckUrl: string;
  keywords: string[];
  /** Helpful short tip in Hebrew shown near the one-tap check button */
  tip?: string;
}

/**
 * Curated Israeli & global gift card official balance-check portals.
 *
 * Why presets + one-tap Copy & Open instead of automated scraping?
 * Israeli gift card portals protect balance checks behind Cloudflare Turnstile /
 * reCAPTCHA & SMS OTP challenges. Automatically copying the code and launching
 * the official portal gives users a reliable, zero-friction, 100% compliant
 * 2-second balance check workflow — paired with AI SMS/Screenshot sync right
 * when they come back.
 */
export const BRAND_BALANCE_PRESETS: BrandBalancePreset[] = [
  {
    id: "buyme",
    displayName: "BUYME",
    balanceCheckUrl: "https://buyme.co.il/check-balance",
    keywords: ["buyme", "buy me", "ביימי", "ביי מי"],
    tip: "הדבק את קוד השובר באתר BUYME לבדיקת יתרה מיידית",
  },
  {
    id: "dreamcard",
    displayName: "Dream Card / FOX",
    balanceCheckUrl: "https://www.dreamcard.co.il",
    keywords: [
      "dream card",
      "dreamcard",
      "דרים קארד",
      "fox",
      "פוקס",
      "terminal x",
      "טרמינל איקס",
      "american eagle",
      "אמריקן איגל",
      "laline",
      "ללין",
      "mango",
      "מנגו",
    ],
    tip: "הזן את מספר הכרטיס באתר Dream Card לבדיקת יתרה",
  },
  {
    id: "tav-hazahav",
    displayName: "תו הזהב / שופרסל",
    balanceCheckUrl: "https://www.shufersal.co.il/online/he/tavhazahav",
    keywords: ["תו הזהב", "tav hazahav", "שופרסל", "shufersal", "תו פלוס"],
    tip: "בדוק יתרת תו הזהב באתר שופרסל עם מספר הכרטיס",
  },
  {
    id: "azrieli",
    displayName: "עזריאלי גיפט קארד",
    balanceCheckUrl: "https://www.azrieli.com",
    keywords: ["azrieli", "עזריאלי"],
    tip: "בדוק יתרת כרטיס מתנה באתר עזריאלי",
  },
  {
    id: "castro",
    displayName: "Castro / Hoodies",
    balanceCheckUrl: "https://www.castro.com",
    keywords: [
      "castro",
      "קסטרו",
      "hoodies",
      "הודיס",
      "urbanica",
      "אורבניקה",
      "carolina lemke",
      "קרולינה למקה",
    ],
  },
  {
    id: "golf",
    displayName: "קבוצת גולף (Golf & Co)",
    balanceCheckUrl: "https://www.golfco.co.il",
    keywords: ["golf", "גולף", "polgat", "פולגת", "kitan", "כיתן", "intima"],
  },
  {
    id: "superpharm",
    displayName: "סופר-פארם",
    balanceCheckUrl: "https://shop.super-pharm.co.il",
    keywords: ["סופר פארם", "סופר-פארם", "super-pharm", "superpharm"],
  },
  {
    id: "ramilevy",
    displayName: "רמי לוי",
    balanceCheckUrl: "https://www.rami-levy.co.il",
    keywords: ["רמי לוי", "rami levy"],
  },
  {
    id: "zara",
    displayName: "ZARA Israel",
    balanceCheckUrl: "https://www.zara.com/il/he/",
    keywords: ["zara", "זארה", "pull&bear", "bershka", "stradivarius"],
  },
  {
    id: "hm",
    displayName: "H&M",
    balanceCheckUrl: "https://www2.hm.com/en_il/",
    keywords: ["h&m", "h & m"],
  },
  {
    id: "ikea",
    displayName: "IKEA ישראל",
    balanceCheckUrl: "https://www.ikea.com/il/he/",
    keywords: ["ikea", "איקאה"],
  },
  {
    id: "amazon",
    displayName: "Amazon",
    balanceCheckUrl: "https://www.amazon.com/gc/balance",
    keywords: ["amazon", "אמזון"],
    tip: "פתח את עמוד יתרת הגיפט קארד בחשבון Amazon",
  },
  {
    id: "wolt",
    displayName: "Wolt",
    balanceCheckUrl: "https://wolt.com",
    keywords: ["wolt", "וולט"],
  },
];

export interface ResolvedBalanceCheck {
  url: string;
  brandName: string;
  isPreset: boolean;
  tip?: string;
}

export function matchBrandPreset(
  merchantOrIssuer: string,
  title?: string
): BrandBalancePreset | null {
  const haystack = `${merchantOrIssuer} ${title ?? ""}`.toLowerCase().trim();
  if (!haystack) return null;

  for (const preset of BRAND_BALANCE_PRESETS) {
    if (preset.keywords.some((kw) => haystack.includes(kw))) {
      return preset;
    }
  }
  return null;
}

/**
 * Resolves the best official balance-check portal for a gift card or store credit:
 * 1. Explicit `balanceCheckUrl` saved on the item
 * 2. Matched Israeli/global brand preset (`BUYME`, `Dream Card`, `Tav Hazahav`, etc.)
 * 3. Item's `redeemUrl` fallback
 */
export function resolveBalanceCheckLink(params: {
  merchantOrIssuer: string;
  title?: string;
  balanceCheckUrl?: string;
  redeemUrl?: string;
}): ResolvedBalanceCheck | null {
  const preset = matchBrandPreset(params.merchantOrIssuer, params.title);

  if (isSafeHttpUrl(params.balanceCheckUrl)) {
    return {
      url: params.balanceCheckUrl,
      brandName: preset?.displayName ?? params.merchantOrIssuer,
      isPreset: false,
      tip: preset?.tip,
    };
  }

  if (preset) {
    return {
      url: preset.balanceCheckUrl,
      brandName: preset.displayName,
      isPreset: true,
      tip: preset.tip,
    };
  }

  if (isSafeHttpUrl(params.redeemUrl)) {
    return {
      url: params.redeemUrl,
      brandName: params.merchantOrIssuer,
      isPreset: false,
    };
  }

  return null;
}
