import { create as createQrCode } from "qrcode";

/**
 * ISO/IEC 15417 Code 128 symbol bar/space width patterns (indices 0..106).
 * Entries 0..105 have 6 alternating bar/space widths summing to 11 modules.
 * Entry 106 (STOP) has 7 alternating bar/space widths summing to 13 modules.
 */
export const CODE128_PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131",
  // 103: Start A, 104: Start B, 105: Start C, 106: Stop
  "211412", "211214", "211232", "2331112",
] as const;

const CODE_C_SWITCH = 99;
const CODE_B_SWITCH = 100;
const START_B = 104;
const START_C = 105;
const STOP_CODE = 106;
const CODE128_QUIET_ZONE = 10;
const QR_QUIET_ZONE = 4;

export interface EncodedBarcode {
  /** Single SVG path string encoding all black bars (height = 1, scalable via viewBox) */
  pathData: string;
  /** Total SVG width in module units (including left & right 10-module quiet zones) */
  totalWidth: number;
  quietZone: number;
  /** Code values emitted (Start, payload, Mod-103 checksum, Stop) */
  codes: number[];
}

export interface EncodedQrCode {
  /** Single SVG path string encoding all dark QR modules */
  pathData: string;
  /** Total SVG width/height in module units (including 4-module quiet zone on all sides) */
  viewBoxSize: number;
  quietZone: number;
}

const PRINTABLE_ASCII_RE = /^[\x20-\x7E]+$/;
const SEPARATOR_RE = /[-\s/]/;

export function hasCodeSeparators(value: string): boolean {
  return SEPARATOR_RE.test(value);
}

export function stripCodeSeparators(value: string): string {
  return value.replace(/[-\s/]+/g, "");
}

/**
 * Formats unbroken numeric voucher/card codes (8+ digits) into clean 4-digit
 * chunks (e.g. "6392 0184 5520 1190") so a cashier with a paper-only 1D laser
 * scanner can read and type the number manually without losing their place.
 */
export function formatCodeForDictation(value: string): string {
  const trimmed = value.trim();
  if (!/^\d{8,}$/.test(trimmed)) return trimmed;
  return trimmed.replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function canEncodeCode128(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 80 && PRINTABLE_ASCII_RE.test(trimmed);
}

function countLeadingDigits(str: string, startIndex: number): number {
  let count = 0;
  while (startIndex + count < str.length) {
    const code = str.charCodeAt(startIndex + count);
    if (code < 48 || code > 57) break;
    count += 1;
  }
  return count;
}

/**
 * Encodes an ASCII gift-card or voucher code into an ISO/IEC 15417 Code 128
 * vector SVG path, automatically using double-density Code 128C for long digit
 * runs so 16-digit card numbers stay wide and easy for laser scanners to read.
 */
export function encodeCode128(rawValue: string): EncodedBarcode | null {
  const value = rawValue.trim();
  if (!canEncodeCode128(value)) return null;

  const codes: number[] = [];
  let i = 0;
  const initialDigits = countLeadingDigits(value, 0);
  const startInC =
    initialDigits === value.length
      ? initialDigits >= 2 && initialDigits % 2 === 0
      : initialDigits >= 4;

  let mode: "B" | "C" = startInC ? "C" : "B";
  codes.push(mode === "C" ? START_C : START_B);

  while (i < value.length) {
    if (mode === "C") {
      const digits = countLeadingDigits(value, i);
      if (digits >= 2) {
        codes.push(Number(value.slice(i, i + 2)));
        i += 2;
      } else {
        codes.push(CODE_B_SWITCH);
        mode = "B";
      }
    } else {
      const digits = countLeadingDigits(value, i);
      const remaining = value.length - i;
      const shouldSwitchToC =
        (digits === remaining && digits >= 4 && digits % 2 === 0) ||
        digits >= 6;

      if (shouldSwitchToC) {
        codes.push(CODE_C_SWITCH);
        mode = "C";
      } else {
        codes.push(value.charCodeAt(i) - 32);
        i += 1;
      }
    }
  }

  // ISO/IEC 15417 weighted modulo-103 checksum
  let checksum = codes[0];
  for (let pos = 1; pos < codes.length; pos += 1) {
    checksum += codes[pos] * pos;
  }
  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  // Convert bar/space run lengths into a single crisp SVG path
  let cursorX = CODE128_QUIET_ZONE;
  const segments: string[] = [];

  for (const symbol of codes) {
    const pattern = CODE128_PATTERNS[symbol];
    if (!pattern) return null;
    for (let idx = 0; idx < pattern.length; idx += 1) {
      const width = Number(pattern[idx]);
      if (idx % 2 === 0) {
        segments.push(`M${cursorX} 0h${width}v1h-${width}z`);
      }
      cursorX += width;
    }
  }

  return {
    pathData: segments.join(""),
    totalWidth: cursorX + CODE128_QUIET_ZONE,
    quietZone: CODE128_QUIET_ZONE,
    codes,
  };
}

/**
 * Encodes any UTF-8 gift-card code or URL into an ISO/IEC 18004 QR Code
 * vector SVG path (100% locally in the browser — never transmitted externally).
 */
export function encodeQrCodeSvgPath(rawValue: string): EncodedQrCode | null {
  const value = rawValue.trim();
  if (!value) return null;

  try {
    const qr = createQrCode(value, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const segments: string[] = [];

    for (let row = 0; row < size; row += 1) {
      let runStart = -1;
      for (let col = 0; col <= size; col += 1) {
        const isDark = col < size && Boolean(qr.modules.get(row, col));
        if (isDark && runStart === -1) {
          runStart = col;
        } else if (!isDark && runStart !== -1) {
          const runWidth = col - runStart;
          segments.push(
            `M${runStart + QR_QUIET_ZONE} ${row + QR_QUIET_ZONE}h${runWidth}v1h-${runWidth}z`
          );
          runStart = -1;
        }
      }
    }

    return {
      pathData: segments.join(""),
      viewBoxSize: size + QR_QUIET_ZONE * 2,
      quietZone: QR_QUIET_ZONE,
    };
  } catch {
    return null;
  }
}
