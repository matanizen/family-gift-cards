import { logoResponse } from "@/lib/logo";

/** iOS home-screen icon, rendered from src/lib/logo.ts. */
export function GET() {
  return logoResponse(180);
}
