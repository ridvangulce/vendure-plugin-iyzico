import { Payment, TransactionalConnection } from '@vendure/core';
import { gql } from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createEnvironment, populateOptions, usesPostgres } from './support/environment';
import { createFakeIyzico } from './support/fake-iyzico';
import {
  addItem,
  applyCoupon,
  createIyzicoPayment,
  createOrder,
  createPaymentMethod,
  getOrder,
  openPaymentPage,
  postCallback,
  startPayment,
  transitionTo,
} from './support/shop';

const PORT = 3051;
const iyzico = createFakeIyzico(3052);
const { server, shopClient, adminClient } = createEnvironment(PORT, iyzico.url);

let promotionId: string;

beforeAll(async () => {
  await iyzico.start();
  await server.init(populateOptions);
  await adminClient.asSuperAdmin();
  await createPaymentMethod(adminClient);
  const result = await adminClient.query<{ createPromotion: { id: string } }>(gql`
    mutation {
      createPromotion(
        input: {
          enabled: true
          couponCode: "YUZDE17"
          translations: [{ languageCode: en, name: "17%" }]
          conditions: []
          actions: [
            { code: "order_percentage_discount", arguments: [{ name: "discount", value: "17" }] }
          ]
        }
      ) {
        ... on Promotion {
          id
        }
      }
    }
  `);
  promotionId = result.createPromotion.id;
});

afterAll(async () => {
  await server.destroy();
  iyzico.stop();
});

beforeEach(() => {
  iyzico.behaviour.down = false;
  iyzico.behaviour.breakSignature = false;
});

const openPage = () => openPaymentPage(shopClient);
const startCheckout = () => startPayment(shopClient);
const sendCallback = (token: string, url = iyzico.request(token).callbackUrl) =>
  postCallback(url, token);

async function sendWebhook(token: string) {
  const [channelToken, methodId] = iyzico.request(token).callbackUrl.split('/').slice(-3);
  const response = await fetch(
    `http://localhost:${PORT}/iyzico/webhook/${channelToken}/${methodId}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, status: 'SUCCESS', iyziEventType: 'CHECKOUT_FORM_AUTH' }),
    },
  );
  return response.status;
}

/**
 * Counts the payment rows themselves. When a payment is added twice at the same time, Vendure
 * detaches the first one from the order, so the order alone would hide the duplicate.
 */
function countPayments(transactionId: string): Promise<number> {
  return server.app
    .get(TransactionalConnection)
    .rawConnection.getRepository(Payment)
    .countBy({ transactionId });
}

const resultPage = (code: string, outcome: string) =>
  `https://shop.test/checkout/result/${code}?lang=tr&payment=${outcome}`;

describe('createIyzicoPayment', () => {
  it('sends the order to iyzico, with a discount and shipping', async () => {
    const code = await createOrder(shopClient);
    await addItem(shopClient, 'FINCAN', 3);
    await applyCoupon(shopClient, 'YUZDE17');
    await transitionTo(shopClient, 'ArrangingPayment');
    const request = iyzico.request(await openPage());

    const order = await getOrder(adminClient, code);
    expect(Number(request.price) * 100).toBeCloseTo(order.totalWithTax);
    expect(request).toMatchObject({
      basketId: code,
      paidPrice: request.price,
      forceThreeDS: 1,
      buyer: { name: 'Ayşe', identityNumber: '11111111111' },
    });
    expect(request.basketItems.map((item) => item.name)).toEqual([
      '2 x Kahve',
      '3 x Fincan',
      'Shipping',
    ]);
  });

  it('needs an order that is ready to be paid', async () => {
    await createOrder(shopClient);
    await expect(createIyzicoPayment(shopClient)).resolves.toMatchObject({ code: 'ORDER_STATE' });
  });

  it('names the missing order details', async () => {
    await createOrder(shopClient, { phoneNumber: undefined });
    await transitionTo(shopClient, 'ArrangingPayment');
    await expect(createIyzicoPayment(shopClient)).resolves.toMatchObject({
      code: 'ORDER_DETAILS',
      message: expect.stringContaining('phone number') as string,
    });
  });

  it('reports that iyzico is not available', async () => {
    await createOrder(shopClient);
    await transitionTo(shopClient, 'ArrangingPayment');
    iyzico.behaviour.down = true;
    await expect(createIyzicoPayment(shopClient)).resolves.toMatchObject({ code: 'PROVIDER' });
  });
});

describe('a payment', () => {
  it('completes the order and sends the customer back to the shop', async () => {
    const { code, token } = await startCheckout();
    const paymentId = iyzico.pay(token);

    await expect(sendCallback(token)).resolves.toEqual({
      status: 303,
      location: resultPage(code, 'success'),
    });
    const order = await getOrder(adminClient, code);
    expect(order.state).toBe('PaymentSettled');
    expect(order.payments).toMatchObject([
      { state: 'Settled', amount: order.totalWithTax, transactionId: paymentId },
    ]);
  });

  it('is completed by the notification if the customer closes the browser', async () => {
    const { code, token } = await startCheckout();
    iyzico.pay(token);
    await expect(sendWebhook(token)).resolves.toBe(200);
    await expect(getOrder(adminClient, code)).resolves.toMatchObject({ state: 'PaymentSettled' });
  });

  it('is recorded only once', async () => {
    const { code, token } = await startCheckout();
    const paymentId = iyzico.pay(token);
    await sendCallback(token);
    await expect(sendWebhook(token)).resolves.toBe(200);
    await expect(sendCallback(token)).resolves.toMatchObject({
      location: resultPage(code, 'success'),
    });
    expect((await getOrder(adminClient, code)).payments).toHaveLength(1);
    await expect(countPayments(paymentId)).resolves.toBe(1);
  });

  // SQLite has a single connection and no row locks, so this says nothing there.
  it.runIf(usesPostgres)('is recorded once when 20 requests arrive together', async () => {
    const { code, token } = await startCheckout();
    const paymentId = iyzico.pay(token);
    const results = await Promise.all(
      Array.from({ length: 20 }, async (_, i) =>
        i % 2 ? sendWebhook(token) : (await sendCallback(token)).location,
      ),
    );
    expect(new Set(results)).toEqual(new Set([200, resultPage(code, 'success')]));
    const order = await getOrder(adminClient, code);
    expect(order.state).toBe('PaymentSettled');
    expect(order.payments).toHaveLength(1);
    await expect(countPayments(paymentId)).resolves.toBe(1);
  });

  it('can be tried again after it failed', async () => {
    const { code, token } = await startCheckout();
    await expect(sendCallback(token)).resolves.toMatchObject({
      location: resultPage(code, 'failure'),
    });
    iyzico.pay(token, { status: 'FAILURE' });
    await expect(sendCallback(token)).resolves.toMatchObject({
      location: resultPage(code, 'failure'),
    });
    await expect(sendWebhook(token)).resolves.toBe(200);
    expect((await getOrder(adminClient, code)).payments).toHaveLength(0);

    const secondToken = await openPage();
    iyzico.pay(secondToken);
    await sendCallback(secondToken);
    await expect(getOrder(adminClient, code)).resolves.toMatchObject({ state: 'PaymentSettled' });
  });

  it('leaves the order open if it became more expensive in the meantime', async () => {
    const { code, token } = await startCheckout();
    const paid = Math.round(Number(iyzico.request(token).price) * 100);
    await transitionTo(shopClient, 'AddingItems');
    await addItem(shopClient, 'FINCAN', 10);
    iyzico.pay(token);
    await sendCallback(token);

    const order = await getOrder(adminClient, code);
    expect(order.state).toBe('ArrangingPayment');
    expect(order.payments).toMatchObject([{ state: 'Settled', amount: paid }]);

    const secondToken = await openPage();
    expect(Number(iyzico.request(secondToken).price) * 100).toBeCloseTo(order.totalWithTax - paid);
    iyzico.pay(secondToken);
    await sendCallback(secondToken);
    await expect(getOrder(adminClient, code)).resolves.toMatchObject({ state: 'PaymentSettled' });
  });

  it('is recorded even if the coupon expired in the meantime', async () => {
    const code = await createOrder(shopClient);
    await applyCoupon(shopClient, 'YUZDE17');
    await transitionTo(shopClient, 'ArrangingPayment');
    const token = await openPage();
    const setEnabled = (enabled: boolean) =>
      adminClient.query(
        gql`
          mutation ($id: ID!, $enabled: Boolean!) {
            updatePromotion(input: { id: $id, enabled: $enabled }) {
              __typename
            }
          }
        `,
        { id: promotionId, enabled },
      );
    await setEnabled(false);
    try {
      const transactionId = iyzico.pay(token);
      await sendCallback(token);
      const order = await getOrder(adminClient, code);
      expect(order.payments).toMatchObject([{ state: 'Settled', transactionId }]);
      expect(order.payments[0]!.amount).toBeLessThan(order.totalWithTax);
      expect(order.state).toBe('ArrangingPayment');
    } finally {
      await setEnabled(true);
    }
  });
});

describe('a payment under review', () => {
  async function startReview() {
    const { code, token } = await startCheckout();
    iyzico.pay(token, { fraudStatus: 0 });
    await expect(sendCallback(token)).resolves.toMatchObject({
      location: resultPage(code, 'pending'),
    });
    const order = await getOrder(adminClient, code);
    expect(order).toMatchObject({
      state: 'PaymentAuthorized',
      payments: [{ state: 'Authorized' }],
    });
    return { code, token, paymentId: order.payments[0]!.id };
  }

  it('is settled when iyzico approves it', async () => {
    const { code, token } = await startReview();
    iyzico.review(token, 1);
    await sendWebhook(token);
    await expect(getOrder(adminClient, code)).resolves.toMatchObject({
      state: 'PaymentSettled',
      payments: [{ state: 'Settled' }],
    });
  });

  it('is cancelled when iyzico rejects it', async () => {
    const { code, token } = await startReview();
    iyzico.review(token, -1);
    await sendWebhook(token);
    await expect(getOrder(adminClient, code)).resolves.toMatchObject({
      payments: [{ state: 'Cancelled' }],
    });
  });

  it("can't be settled or cancelled by hand before that", async () => {
    const { code, paymentId } = await startReview();
    const result = await adminClient.query<Record<string, { __typename: string }>>(
      gql`
        mutation ($id: ID!) {
          settlePayment(id: $id) {
            __typename
          }
          cancelPayment(id: $id) {
            __typename
          }
        }
      `,
      { id: paymentId },
    );
    expect(result).toMatchObject({
      settlePayment: { __typename: 'SettlePaymentError' },
      cancelPayment: { __typename: 'CancelPaymentError' },
    });
    await expect(getOrder(adminClient, code)).resolves.toMatchObject({
      state: 'PaymentAuthorized',
      payments: [{ state: 'Authorized' }],
    });
  });
});

describe('untrusted input', () => {
  it('does not record a result with a wrong signature, and asks for a new notification', async () => {
    const { code, token } = await startCheckout();
    iyzico.pay(token);
    iyzico.behaviour.breakSignature = true;
    await expect(sendCallback(token)).resolves.toMatchObject({
      location: resultPage(code, 'pending'),
    });
    await expect(sendWebhook(token)).resolves.toBe(500);
    expect((await getOrder(adminClient, code)).payments).toHaveLength(0);
  });

  it('does not let customers record a payment themselves', async () => {
    const { code } = await startCheckout();
    await expect(
      shopClient.query(gql`
        mutation {
          addPaymentToOrder(
            input: {
              method: "kart"
              metadata: { paymentId: "1", token: "t", amount: 999999, fraudStatus: 1 }
            }
          ) {
            __typename
          }
        }
      `),
    ).rejects.toThrow(/createIyzicoPayment/);
    expect((await getOrder(adminClient, code)).payments).toHaveLength(0);
  });

  it('does not report the payment of one order for another order', async () => {
    const first = await startCheckout();
    const second = await startCheckout();
    iyzico.pay(first.token);
    const url = iyzico.request(second.token).callbackUrl;
    await expect(sendCallback(first.token, url)).resolves.toMatchObject({
      location: resultPage(second.code, 'failure'),
    });
    expect((await getOrder(adminClient, second.code)).payments).toHaveLength(0);
  });

  it('ignores unknown payment methods and requests without a token', async () => {
    const { token } = await startCheckout();
    const { callbackUrl } = iyzico.request(token);
    const unknownMethod = callbackUrl.replace(/\/[^/]+(\/[^/]+)$/, '/999$1');
    await expect(sendCallback(token, unknownMethod)).resolves.toMatchObject({ status: 404 });

    const response = await fetch(callbackUrl, { method: 'POST', redirect: 'manual' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toContain('payment=failure');
  });
});
