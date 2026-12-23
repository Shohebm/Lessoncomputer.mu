import crypto from 'crypto'

// Meta signs every webhook POST with the app secret: the X-Hub-Signature-256 header is
// "sha256=" + hex(HMAC-SHA256(appSecret, rawRequestBody)). Verifying it is the only way to
// know a delivery really came from Meta — the webhook URL itself is public.
//
// Fails closed: with no secret configured, or a missing/malformed header, nothing verifies.
export function verifyMetaSignature(rawBody: string, signatureHeader: string | null, appSecret: string | undefined): boolean {
  if (!appSecret || !signatureHeader?.startsWith('sha256=')) return false

  const received = signatureHeader.slice('sha256='.length)
  if (!/^[0-9a-f]{64}$/i.test(received)) return false

  const expected = crypto.createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex')
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received.toLowerCase(), 'hex'))
}
