/**
 * Single user-facing message for operator/configuration failures
 * (missing env vars, unapplied migrations, unconfigured providers).
 * The technical detail belongs in server logs (console.error), never
 * in copy shown to a family member.
 */
export const SERVICE_UNAVAILABLE_MESSAGE =
  "השירות לא זמין כרגע, נסה שוב מאוחר יותר";
