import { gql } from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createEnvironment, populateOptions, usesPostgres } from './support/environment';
import { createFakeIyzico } from './support/fake-iyzico';
import { createPaymentMethod, getOrder, postCallback, startPayment } from './support/shop';

const iyzico = createFakeIyzico(3054);
const { server, shopClient, adminClient } = createEnvironment(3053, iyzico.url);

beforeAll(async () => {
  await iyzico.start();
  await server.init(populateOptions);
  await adminClient.asSuperAdmin();
  await createPaymentMethod(adminClient);
});

afterAll(async () => {
  await server.destroy();
  iyzico.stop();
});

beforeEach(() => {
  iyzico.behaviour.loseResponse = false;
  iyzico.behaviour.refuseRefund = false;
  iyzico.refundRequests.length = 0;
});

interface RefundResult {
  id?: string;
  state?: string;
  total?: number;
  transactionId?: string;
  metadata?: Record<string, string>;
  errorCode?: string;
}

async function refund(paymentId: string, amount: number): Promise<RefundResult> {
  const { refundOrder } = await adminClient.query<{ refundOrder: RefundResult }>(
    gql`
      mutation ($input: RefundOrderInput!) {
        refundOrder(input: $input) {
          ... on Refund {
            id
            state
            total
            transactionId
            metadata
          }
          ... on ErrorResult {
            errorCode
          }
        }
      }
    `,
    { input: { paymentId, amount, reason: 'Müşteri vazgeçti' } },
  );
  return refundOrder;
}

async function createPaidOrder() {
  const { code, token } = await startPayment(shopClient);
  const iyzicoPaymentId = iyzico.pay(token);
  await postCallback(iyzico.request(token).callbackUrl, token);
  const order = await getOrder(adminClient, code);
  expect(order.state).toBe('PaymentSettled');
  const { id: paymentId, amount } = order.payments[0]!;
  return { paymentId, amount, iyzicoPaymentId, price: iyzico.request(token).price };
}

describe('a refund', () => {
  it('returns the whole payment', async () => {
    const { paymentId, amount, iyzicoPaymentId, price } = await createPaidOrder();
    await expect(refund(paymentId, amount)).resolves.toMatchObject({
      state: 'Settled',
      total: amount,
      transactionId: `refund-${iyzicoPaymentId}`,
    });
    expect(iyzico.refundRequests).toMatchObject([
      { paymentId: iyzicoPaymentId, price, currency: 'USD' },
    ]);
    await expect(refund(paymentId, amount)).resolves.toMatchObject({
      errorCode: 'REFUND_AMOUNT_ERROR',
    });
    expect(iyzico.refundRequests).toHaveLength(1);
  });

  it('of a part of the payment is refused without contacting iyzico', async () => {
    const { paymentId, amount } = await createPaidOrder();
    await expect(refund(paymentId, amount - 1)).resolves.toMatchObject({
      state: 'Failed',
      metadata: { errorMessage: expect.stringContaining('full amount') as string },
    });
    expect(iyzico.refundRequests).toHaveLength(0);
    await expect(refund(paymentId, amount)).resolves.toMatchObject({ state: 'Settled' });
  });

  it('can be tried again after iyzico refused it', async () => {
    const { paymentId, amount } = await createPaidOrder();
    iyzico.behaviour.refuseRefund = true;
    await expect(refund(paymentId, amount)).resolves.toMatchObject({
      state: 'Failed',
      metadata: { errorCode: '10057', errorMessage: 'Kart sahibi bu işlemi yapamaz' },
    });
    iyzico.behaviour.refuseRefund = false;
    await expect(refund(paymentId, amount)).resolves.toMatchObject({ state: 'Settled' });
  });

  it('stays pending without an answer, and is not sent a second time', async () => {
    const { paymentId, amount } = await createPaidOrder();
    iyzico.behaviour.loseResponse = true;
    const pending = await refund(paymentId, amount);
    expect(pending).toMatchObject({
      state: 'Pending',
      metadata: { errorMessage: expect.stringContaining('iyzico panel') as string },
    });
    iyzico.behaviour.loseResponse = false;
    await expect(refund(paymentId, amount)).resolves.toMatchObject({
      errorCode: 'REFUND_AMOUNT_ERROR',
    });
    expect(iyzico.refundRequests).toHaveLength(1);

    const { settleRefund } = await adminClient.query<{ settleRefund: { state: string } }>(
      gql`
        mutation ($id: ID!) {
          settleRefund(input: { id: $id, transactionId: "panel" }) {
            ... on Refund {
              state
            }
          }
        }
      `,
      { id: pending.id },
    );
    expect(settleRefund.state).toBe('Settled');
  });

  it('is settled if the payment was already cancelled in the iyzico panel', async () => {
    const { paymentId, amount, iyzicoPaymentId } = await createPaidOrder();
    iyzico.cancelInPanel(iyzicoPaymentId);
    await expect(refund(paymentId, amount)).resolves.toMatchObject({ state: 'Settled' });
  });

  // SQLite has a single connection and no row locks, so this says nothing there.
  it.runIf(usesPostgres)('is sent once when two are created together', async () => {
    const { paymentId, amount } = await createPaidOrder();
    const results = await Promise.all(Array.from({ length: 5 }, () => refund(paymentId, amount)));
    expect(iyzico.refundRequests).toHaveLength(1);
    expect(results.filter((result) => result.state === 'Settled')).toHaveLength(1);
  });
});
