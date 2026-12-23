import { describe, expect, it } from 'vitest';

import { resolveOptions } from './options';

const getIdentityNumber = () => '11111111111';

describe('resolveOptions', () => {
  it('removes trailing slashes from vendureHost', () => {
    expect(
      resolveOptions({ vendureHost: 'https://api.shop.com/', getIdentityNumber }).vendureHost,
    ).toBe('https://api.shop.com');
    expect(
      resolveOptions({ vendureHost: 'https://shop.com/vendure//', getIdentityNumber }).vendureHost,
    ).toBe('https://shop.com/vendure');
  });

  it.each(['', 'api.shop.com', 'ftp://shop.com', 'https://shop.com?a=1', 'https://shop.com#a'])(
    'rejects %j',
    (vendureHost) => {
      expect(() => resolveOptions({ vendureHost, getIdentityNumber })).toThrow(/vendureHost/);
    },
  );
});
