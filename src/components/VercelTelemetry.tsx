"use client";

import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import {
  filterTelemetryEvent,
  isSensitiveTelemetryPath,
} from "@/lib/telemetry-filter";

/**
 * Client telemetry wrapper for Vercel Web Analytics & Speed Insights.
 *
 * Two layers of defense:
 * 1. Never mounts measurement scripts on sensitive invite/auth routes (`/join/*`,
 *    `/login`, `/auth/*`), so third-party scripts do not even load while live
 *    invite tokens or legacy fragments are in the address bar.
 * 2. Attaches `beforeSend={filterTelemetryEvent}` on both components so even
 *    soft client navigations drop sensitive routes and strip all query/hash values.
 */
export function VercelTelemetry() {
  const pathname = usePathname();
  if (isSensitiveTelemetryPath(pathname)) {
    return null;
  }

  return (
    <>
      <Analytics beforeSend={filterTelemetryEvent} />
      <SpeedInsights beforeSend={filterTelemetryEvent} />
    </>
  );
}
