import { describe, expect, it } from 'vitest';

import { createAuthorizationHeader, isValidSignature, normalizePrice } from './signature';

describe('createAuthorizationHeader', () => {
  it('creates the same header as the official iyzipay client', () => {
    // Expected value generated with iyzipay 2.0.72.
    expect(
      createAuthorizationHeader({
        apiKey: 'test-api-key',
        secretKey: 'test-secret-key',
        randomKey: 'random-1',
        path: '/v2/payment/refund',
        body: '{"paymentId":"1","price":"10.5","note":"Üsküdar"}',
      }),
    ).toBe(
      'IYZWSv2 YXBpS2V5OnRlc3QtYXBpLWtleSZyYW5kb21LZXk6cmFuZG9tLTEmc2lnbmF0dXJlOjY4ZTNlNGZhMjIwYWNmZTRkN2E3NWE4MDJhY2FiYTNkZGY0ZTQ5MzM2ZTNkYzhlOTZmYjNmNTlhMDY0YWVkNjc=',
    );
  });
});

describe('isValidSignature', () => {
  // Example from https://docs.iyzico.com/en/advanced/response-signature-validation
  const secretKey = 'sandbox-qaIiLIxhjMgx3LSKIVvp6j17NunHOFtD';
  const values = ['22416032', 'TRY', 'basketId', 'conversationId', '10.5', '10.5'];
  const signature = '836c3a6c8db86c81043f2ca74edb13518b54a813f454f8dd762f0dd658610173';

  it('accepts the example in the iyzico docs', () => {
    expect(isValidSignature(secretKey, values, signature)).toBe(true);
  });

  it('rejects changed values and unusable signatures', () => {
    expect(isValidSignature(secretKey, ['22416033', ...values.slice(1)], signature)).toBe(false);
    expect(isValidSignature('other-key', values, signature)).toBe(false);
    for (const bad of [undefined, null, '', 'abc', 5, signature + '0']) {
      expect(isValidSignature(secretKey, values, bad)).toBe(false);
    }
  });
});

describe('normalizePrice', () => {
  it.each([
    ['10', '10'],
    ['100', '100'],
    ['10.0', '10'],
    ['50.00', '50'],
    ['10.50', '10.5'],
    ['10.510', '10.51'],
    ['10.5105', '10.5105'],
    ['0.05', '0.05'],
    [10.5, '10.5'],
    [1200, '1200'],
  ])('%j becomes %s', (price, expected) => {
    expect(normalizePrice(price)).toBe(expected);
  });
});
