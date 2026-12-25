import { logoResponse } from "@/lib/logo";

/**
 * App icons rendered from the V-monogram geometry (src/lib/logo.ts)
 * instead of committed binary PNGs. Whitelisted sizes only.
 */
const SIZES: Record<string, number> = {
  "icon-192.png": 192,
  "icon-512.png": 512,
  "apple-touch-icon.png": 180,
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const size = SIZES[file];
  if (!size) return new Response("Not found", { status: 404 });
  return logoResponse(size);
}
