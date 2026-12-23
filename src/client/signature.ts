import { createHmac, timingSafeEqual } from 'node:crypto';

function hmac(secretKey: string, data: string): string {
  return createHmac('sha256', secretKey).update(data).digest('hex');
}

/**
 * Builds the `Authorization` header. `body` must be the exact string that is sent,
 * because iyzico calculates the same signature from the raw request body.
 */
export function createAuthorizationHeader(input: {
  apiKey: string;
  secretKey: string;
  randomKey: string;
  path: string;
  body: string;
}): string {
  const signature = hmac(input.secretKey, input.randomKey + input.path + input.body);
  const value = `apiKey:${input.apiKey}&randomKey:${input.randomKey}&signature:${signature}`;
  return `IYZWSv2 ${Buffer.from(value).toString('base64')}`;
}

/** iyzico signs prices without trailing zeros: `10.50` as `10.5` and `10.0` as `10`. */
export function normalizePrice(price: string | number): string {
  const text = String(price);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** Checks the `signature` field of a response. The order of `values` is set by iyzico. */
export function isValidSignature(
  secretKey: string,
  values: readonly string[],
  signature: unknown,
): boolean {
  if (typeof signature !== 'string') {
    return false;
  }
  const expected = Buffer.from(hmac(secretKey, values.join(':')));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
