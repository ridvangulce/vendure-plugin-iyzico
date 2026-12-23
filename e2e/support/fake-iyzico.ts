import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

import type { InitializeCheckoutFormInput, RefundInput } from '../../src/client/types';

export const SECRET_KEY = 'fake-secret-key';

interface Form {
  request: InitializeCheckoutFormInput;
  payment?: { paymentId: string; fraudStatus: number; status: string; refunded?: boolean };
}

/**
 * Stands in for the iyzico API. It signs its responses like iyzico, and answers with the
 * errors that were seen in the iyzico sandbox.
 */
export function createFakeIyzico(port: number) {
  const forms = new Map<string, Form>();
  const behaviour = {
    down: false,
    breakSignature: false,
    loseResponse: false,
    refuseRefund: false,
  };
  const refundRequests: RefundInput[] = [];
  let lastPaymentId = 1000;

  const sign = (...values: (string | number)[]) =>
    createHmac('sha256', behaviour.breakSignature ? 'wrong' : SECRET_KEY)
      .update(values.join(':'))
      .digest('hex');
  const failure = (errorCode: string, errorMessage: string) => ({
    status: 'failure',
    errorCode,
    errorMessage,
  });

  function initialize(request: InitializeCheckoutFormInput) {
    const sum = request.basketItems.reduce((a, item) => a + Math.round(+item.price * 100), 0);
    if (sum !== Math.round(+request.price * 100)) {
      return failure('5062', 'Gönderilen tutar tüm kırılımların toplam tutarına eşit olmalıdır');
    }
    const token = randomUUID();
    forms.set(token, { request });
    return {
      status: 'success',
      token,
      paymentPageUrl: `https://pay.test/?token=${token}`,
      signature: sign(request.conversationId, token),
    };
  }

  function retrieve({ token, conversationId }: { token: string; conversationId: string }) {
    const form = forms.get(token);
    if (!form?.payment) {
      return failure('5122', 'Gönderilen tokena ait ödeme bilgisi bulunamadı');
    }
    const { basketId, currency } = form.request;
    const { paymentId, fraudStatus, status } = form.payment;
    const price = Number(form.request.price);
    return {
      status: 'success',
      conversationId,
      token,
      paymentId,
      paymentStatus: status,
      fraudStatus,
      basketId,
      currency,
      price,
      paidPrice: price,
      signature: sign(status, paymentId, currency, basketId, conversationId, price, price, token),
    };
  }

  function refund(request: RefundInput) {
    const { paymentId, price, currency, conversationId } = request;
    refundRequests.push(request);
    const payment = [...forms.values()].find((f) => f.payment?.paymentId === paymentId)?.payment;
    if (!payment || behaviour.refuseRefund) {
      return failure('10057', 'Kart sahibi bu işlemi yapamaz');
    }
    if (payment.refunded) {
      return failure('5088', 'Ödeme önceden iptal edilmiştir');
    }
    payment.refunded = true;
    return {
      status: 'success',
      paymentId,
      price: Number(price),
      currency,
      conversationId,
      refundHostReference: `refund-${paymentId}`,
      signature: sign(paymentId, Number(price), currency, conversationId),
    };
  }

  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      if (behaviour.down) {
        response.writeHead(503).end();
        return;
      }
      const result = request.url?.includes('/initialize/')
        ? initialize(JSON.parse(body) as InitializeCheckoutFormInput)
        : request.url === '/v2/payment/refund'
          ? refund(JSON.parse(body) as RefundInput)
          : retrieve(JSON.parse(body) as { token: string; conversationId: string });
      if (behaviour.loseResponse) {
        response.destroy();
        return;
      }
      response.end(JSON.stringify(result));
    });
  });

  return {
    url: `http://127.0.0.1:${port}`,
    start: () => new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve)),
    behaviour,
    refundRequests,
    request: (token: string) => forms.get(token)!.request,
    /** Does what a customer does on the payment page. Returns the payment id. */
    pay(token: string, { fraudStatus = 1, status = 'SUCCESS' } = {}): string {
      const paymentId = String(++lastPaymentId);
      forms.get(token)!.payment = { paymentId, fraudStatus, status };
      return paymentId;
    },
    cancelInPanel(paymentId: string): void {
      const form = [...forms.values()].find((f) => f.payment?.paymentId === paymentId);
      form!.payment!.refunded = true;
    },
    review(token: string, fraudStatus: 1 | 0 | -1): void {
      forms.get(token)!.payment!.fraudStatus = fraudStatus;
    },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
