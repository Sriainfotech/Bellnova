/**
 * Detects the real type of an uploaded file from its first bytes ("magic
 * numbers"). The client-supplied Content-Type and file name are never trusted.
 */
export interface DetectedFileType {
  contentType: 'application/pdf' | 'image/jpeg' | 'image/png';
  extension: 'pdf' | 'jpg' | 'png';
}

const SIGNATURES: { bytes: number[]; type: DetectedFileType }[] = [
  {
    bytes: [0x25, 0x50, 0x44, 0x46, 0x2d],
    type: { contentType: 'application/pdf', extension: 'pdf' },
  }, // %PDF-
  { bytes: [0xff, 0xd8, 0xff], type: { contentType: 'image/jpeg', extension: 'jpg' } },
  {
    bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    type: { contentType: 'image/png', extension: 'png' },
  },
];

/** Returns the detected type, or null if the file is not an allowed PDF/JPEG/PNG. */
export function detectAllowedFileType(buffer: Buffer): DetectedFileType | null {
  for (const { bytes, type } of SIGNATURES) {
    if (buffer.length >= bytes.length && bytes.every((byte, i) => buffer[i] === byte)) {
      return type;
    }
  }
  return null;
}
