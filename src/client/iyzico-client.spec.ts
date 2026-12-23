import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { IyzicoApiError, IyzicoUnknownResultError } from './errors';
import { IyzicoClient } from './iyzico-client';
import type { InitializeCheckoutFormInput } from './types';

const secretKey = 'test-secret-key';
const sign = (...values: string[]) =>
  createHmac('sha256', secretKey).update(values.join(':')).digest('hex');

interface ReceivedRequest {
  path: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}

let server: Server;
let client: IyzicoClient;
let requests: ReceivedRequest[];
let respond: (response: ServerResponse) => void;

function respondWith(body: unknown, status = 200) {
  respond = (response) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      requests.push({ path: request.url, headers: request.headers, body });
      respond(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  client = new IyzicoClient({
    apiKey: 'test-api-key',
    secretKey,
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 200,
  });
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  requests = [];
});

const address = {
  contactName: 'Ayşe Yılmaz',
  address: 'Üsküdar',
  city: 'İstanbul',
  country: 'Turkey',
};

const formInput: InitializeCheckoutFormInput = {
  conversationId: 'conversation-1',
  basketId: 'ORDER1',
  price: '10.50',
  paidPrice: '10.50',
  currency: 'TRY',
  callbackUrl: 'https://api.shop.test/callback',
  enabledInstallments: [1],
  buyer: {
    id: '1',
    name: 'Ayşe',
    surname: 'Yılmaz',
    identityNumber: '11111111111',
    email: 'test@example.com',
    gsmNumber: '+905350000000',
    registrationAddress: 'Üsküdar',
    city: 'İstanbul',
    country: 'Turkey',
  },
  shippingAddress: address,
  billingAddress: address,
  basketItems: [
    { id: '1', name: 'Kahve', category1: 'Gıda', itemType: 'PHYSICAL', price: '10.50' },
  ],
};

describe('requests', () => {
  it('signs exactly the body that is sent', async () => {
    respondWith({
      status: 'success',
      token: 't-1',
      paymentPageUrl: 'https://pay.test/t-1',
      signature: sign('conversation-1', 't-1'),
    });

    await client.initializeCheckoutForm(formInput);

    expect(requests).toHaveLength(1);
    const { path, headers, body } = requests[0]!;
    expect(path).toBe('/payment/iyzipos/checkoutform/initialize/auth/ecom');
    expect(JSON.parse(body)).toEqual({ ...formInput, paymentGroup: 'PRODUCT' });

    const [scheme, value] = headers.authorization!.split(' ');
    const randomKey = headers['x-iyzi-rnd'] as string;
    const signature = createHmac('sha256', secretKey)
      .update(randomKey + path + body)
      .digest('hex');
    expect(scheme).toBe('IYZWSv2');
    expect(Buffer.from(value!, 'base64').toString()).toBe(
      `apiKey:test-api-key&randomKey:${randomKey}&signature:${signature}`,
    );
  });

  it('does not send keys over plain http', () => {
    const options = { apiKey: 'a', secretKey: 'b' };
    expect(() => new IyzicoClient({ ...options, baseUrl: 'http://api.iyzipay.com' })).toThrow(
      /https/,
    );
  });
});

describe('initializeCheckoutForm', () => {
  it('returns the token and the payment page', async () => {
    respondWith({
      status: 'success',
      token: 't-1',
      paymentPageUrl: 'https://pay.test/t-1',
      signature: sign('conversation-1', 't-1'),
    });
    await expect(client.initializeCheckoutForm(formInput)).resolves.toEqual({
      token: 't-1',
      paymentPageUrl: 'https://pay.test/t-1',
    });
  });

  it('rejects a response with a wrong signature', async () => {
    respondWith({
      status: 'success',
      token: 't-2',
      paymentPageUrl: 'https://pay.test/t-2',
      signature: sign('conversation-1', 't-1'),
    });
    await expect(client.initializeCheckoutForm(formInput)).rejects.toThrow(/signature/);
  });
});

describe('retrieveCheckoutForm', () => {
  const input = { conversationId: 'conversation-1', token: 't-1' };
  const paid = {
    status: 'success',
    paymentStatus: 'SUCCESS',
    paymentId: '900',
    currency: 'TRY',
    basketId: 'ORDER1',
    conversationId: 'conversation-1',
    paidPrice: 10.5,
    price: 10.5,
    token: 't-1',
    fraudStatus: 1,
    signature: sign('SUCCESS', '900', 'TRY', 'ORDER1', 'conversation-1', '10.5', '10.5', 't-1'),
  };

  it('returns a paid form', async () => {
    respondWith(paid);
    await expect(client.retrieveCheckoutForm(input)).resolves.toEqual({
      paid: true,
      paymentId: '900',
      basketId: 'ORDER1',
      currency: 'TRY',
      price: '10.5',
      paidPrice: '10.5',
      fraudStatus: 1,
    });
  });

  it('accepts prices with trailing zeros', async () => {
    // JSON numbers lose them while parsing, text keeps them.
    respondWith({ ...paid, paidPrice: '10.50', price: '10.500' });
    await expect(client.retrieveCheckoutForm(input)).resolves.toMatchObject({ paidPrice: '10.5' });
  });

  it.each(['FAILURE', 'INIT_THREEDS', undefined])(
    'treats paymentStatus %s as not paid',
    async (paymentStatus) => {
      respondWith({ status: 'success', paymentStatus });
      await expect(client.retrieveCheckoutForm(input)).resolves.toEqual({
        paid: false,
        paymentStatus,
      });
    },
  );

  it.each([
    ['a lower amount', { paidPrice: 1 }],
    ['another order', { basketId: 'ORDER2' }],
    ['another currency', { currency: 'USD' }],
    ['no signature', { signature: undefined }],
  ])('rejects a response with %s', async (_, change) => {
    respondWith({ ...paid, ...change });
    await expect(client.retrieveCheckoutForm(input)).rejects.toThrow(IyzicoUnknownResultError);
  });

  it('rejects the valid answer of another token', async () => {
    respondWith(paid);
    await expect(client.retrieveCheckoutForm({ ...input, token: 't-2' })).rejects.toThrow(
      IyzicoUnknownResultError,
    );
  });

  it('rejects an unknown fraudStatus', async () => {
    respondWith({ ...paid, fraudStatus: 7 });
    await expect(client.retrieveCheckoutForm(input)).rejects.toThrow(/fraudStatus/);
  });
});

describe('refund', () => {
  const input = {
    conversationId: 'refund-1',
    paymentId: '900',
    price: '10.50',
    currency: 'TRY',
  } as const;

  it('refunds a payment', async () => {
    respondWith({
      status: 'success',
      paymentId: '900',
      price: 10.5,
      refundHostReference: 'ref-1',
      signature: sign('900', '10.5', 'TRY', 'refund-1'),
    });
    await expect(client.refund(input)).resolves.toEqual({
      paymentId: '900',
      refundHostReference: 'ref-1',
    });
    expect(requests[0]!.path).toBe('/v2/payment/refund');
    expect(JSON.parse(requests[0]!.body)).toEqual(input);
  });

  it('reports a refusal by iyzico with its error code', async () => {
    respondWith({ status: 'failure', errorCode: '5093', errorMessage: 'Refund refused' }, 400);
    const error: unknown = await client.refund(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IyzicoApiError);
    expect(error).toMatchObject({ message: 'Refund refused', errorCode: '5093' });
  });

  it.each<[string, (response: ServerResponse) => void]>([
    ['a timeout', () => undefined],
    ['a dropped connection', (response) => response.destroy()],
    ['an HTML page', (response) => response.end('<html></html>')],
    ['an empty object', (response) => response.end('{}')],
    [
      'a server error',
      (response) => response.writeHead(502).end('{"status":"failure","errorMessage":"x"}'),
    ],
    ['a missing signature', (response) => response.end('{"status":"success"}')],
    ['a redirect', (response) => response.writeHead(307, { Location: '/other' }).end()],
  ])('reports an unknown result after %s and does not retry', async (_, handler) => {
    respond = handler;
    await expect(client.refund(input)).rejects.toThrow(IyzicoUnknownResultError);
    expect(requests).toHaveLength(1);
  });

  it('keeps the keys out of error messages', async () => {
    respondWith('nope', 500);
    const error = (await client.refund(input).catch((e: unknown) => e)) as Error;
    expect(error.message).not.toMatch(/test-secret-key|test-api-key/);
  });
});
