import type { Order } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { buildCheckoutForm } from './build-checkout-form';

const address = {
  fullName: 'Ayşe Yılmaz',
  streetLine1: 'Moda Cad. 1',
  streetLine2: 'Daire 2',
  city: 'İstanbul',
  postalCode: '34710',
  country: 'Türkiye',
};

const line = (id: number, price: number, name = 'Kahve') => ({
  id,
  quantity: 1,
  proratedLinePriceWithTax: price,
  productVariant: { name },
});

function createOrder(changes: object = {}): Order {
  return {
    code: 'ORDER1',
    currencyCode: 'TRY',
    customer: {
      id: 7,
      firstName: 'Ayşe',
      lastName: 'Yılmaz',
      emailAddress: 'ayse@example.com',
      phoneNumber: '+905350000000',
    },
    shippingAddress: address,
    billingAddress: {},
    lines: [line(1, 2050)],
    shippingLines: [{ id: 3, discountedPriceWithTax: 1000 }],
    surcharges: [],
    ...changes,
  } as unknown as Order;
}

const options = {
  amount: 3050,
  precision: 2,
  identityNumber: '11111111111',
  conversationId: 'c-1',
  callbackUrl: 'https://api.shop.test/callback',
  require3DSecure: true,
  locale: 'tr',
} as const;

const prices = (order: Order, amount: number, precision = 2) =>
  buildCheckoutForm(order, { ...options, amount, precision }).basketItems.map((i) => i.price);

describe('buildCheckoutForm', () => {
  it('creates the full request', () => {
    const expectedAddress = {
      contactName: 'Ayşe Yılmaz',
      address: 'Moda Cad. 1 Daire 2',
      city: 'İstanbul',
      country: 'Türkiye',
      zipCode: '34710',
    };
    expect(buildCheckoutForm(createOrder(), { ...options, ip: '85.34.78.112' })).toEqual({
      conversationId: 'c-1',
      basketId: 'ORDER1',
      locale: 'tr',
      price: '30.50',
      paidPrice: '30.50',
      currency: 'TRY',
      callbackUrl: 'https://api.shop.test/callback',
      enabledInstallments: [1],
      forceThreeDS: 1,
      buyer: {
        id: '7',
        name: 'Ayşe',
        surname: 'Yılmaz',
        identityNumber: '11111111111',
        email: 'ayse@example.com',
        gsmNumber: '+905350000000',
        registrationAddress: 'Moda Cad. 1 Daire 2',
        city: 'İstanbul',
        country: 'Türkiye',
        zipCode: '34710',
        ip: '85.34.78.112',
      },
      shippingAddress: expectedAddress,
      billingAddress: expectedAddress,
      basketItems: [
        {
          id: 'line-1',
          name: '1 x Kahve',
          category1: 'Product',
          itemType: 'PHYSICAL',
          price: '20.50',
        },
        {
          id: 'shipping-3',
          name: 'Shipping',
          category1: 'Shipping',
          itemType: 'VIRTUAL',
          price: '10.00',
        },
      ],
    });
  });

  it('leaves out free products and free shipping', () => {
    const order = createOrder({
      lines: [line(1, 2050), line(2, 0, 'Hediye')],
      shippingLines: [{ id: 3, discountedPriceWithTax: 0 }],
    });
    expect(prices(order, 2050)).toEqual(['20.50']);
  });

  it('includes surcharges and spreads negative ones over the other items', () => {
    const surcharges = [
      { id: 1, description: 'Paketleme', priceWithTax: 500 },
      { id: 2, description: 'Puan', priceWithTax: -355 },
    ];
    // 2050 + 1000 + 500 - 355 = 3195
    expect(prices(createOrder({ surcharges }), 3195)).toEqual(['18.45', '9.00', '4.50']);
  });

  it('covers only the open amount of a partly paid order', () => {
    expect(prices(createOrder(), 1525)).toEqual(['10.25', '5.00']);
  });

  it('supports shops with three decimal places', () => {
    const order = createOrder({ lines: [line(1, 10335), line(2, 10335)], shippingLines: [] });
    expect(prices(order, 20670, 3)).toEqual(['10.34', '10.33']);
  });

  it('sends digital orders without a shipping address', () => {
    const form = buildCheckoutForm(
      createOrder({ shippingAddress: {}, billingAddress: address, shippingLines: [] }),
      { ...options, amount: 2050 },
    );
    expect(form).not.toHaveProperty('shippingAddress');
    expect(form.basketItems[0]!.itemType).toBe('VIRTUAL');
  });

  it('lists everything that is missing, without any customer data', () => {
    const order = createOrder({
      customer: { id: 7, firstName: 'Ayşe', lastName: ' ', emailAddress: 'ayse@example.com' },
      shippingAddress: { ...address, city: '' },
    });
    expect(() => buildCheckoutForm(order, options)).toThrow(
      /^iyzico needs more order details: city, last name, phone number$/,
    );
  });

  it.each([
    ['an unsupported currency', { currencyCode: 'JPY' }, 3050],
    ['a zero amount', {}, 0],
    ['no priced items', { lines: [], shippingLines: [] }, 100],
  ])('rejects %s', (_, changes, amount) => {
    expect(() => buildCheckoutForm(createOrder(changes), { ...options, amount })).toThrow(
      expect.objectContaining({ name: 'IyzicoOrderError' }) as Error,
    );
  });
});
