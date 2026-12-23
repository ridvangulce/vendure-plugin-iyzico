import { randomUUID } from 'node:crypto';

import { IyzicoApiError, IyzicoUnknownResultError } from './errors';
import { createAuthorizationHeader, isValidSignature, normalizePrice } from './signature';
import type {
  InitializeCheckoutFormInput,
  InitializeCheckoutFormResult,
  RefundInput,
  RefundResult,
  RetrieveCheckoutFormInput,
  RetrieveCheckoutFormResult,
} from './types';

const CHECKOUT_FORM_PATH = '/payment/iyzipos/checkoutform';

export interface IyzicoClientOptions {
  apiKey: string;
  secretKey: string;
  /** `https://api.iyzipay.com` or `https://sandbox-api.iyzipay.com`. */
  baseUrl: string;
  /** Default: 30 seconds. */
  timeoutMs?: number;
}

type JsonObject = Record<string, unknown>;

export class IyzicoClient {
  private readonly baseUrl: string;

  constructor(private readonly options: IyzicoClientOptions) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw new Error('The iyzico base URL must start with https://');
    }
    this.baseUrl = url.origin;
  }

  /** Opens a payment page. The customer is then sent to `paymentPageUrl`. */
  async initializeCheckoutForm(
    input: InitializeCheckoutFormInput,
  ): Promise<InitializeCheckoutFormResult> {
    const response = await this.post(`${CHECKOUT_FORM_PATH}/initialize/auth/ecom`, {
      paymentGroup: 'PRODUCT',
      ...input,
    });
    const token = readText(response, 'token');
    const paymentPageUrl = readText(response, 'paymentPageUrl');
    this.verify(response, [input.conversationId, token]);
    return { token, paymentPageUrl };
  }

  /** Asks iyzico for the result of a payment page. */
  async retrieveCheckoutForm(
    input: RetrieveCheckoutFormInput,
  ): Promise<RetrieveCheckoutFormResult> {
    const response = await this.post(`${CHECKOUT_FORM_PATH}/auth/ecom/detail`, { ...input });
    const { paymentStatus } = response;
    if (paymentStatus !== 'SUCCESS') {
      return {
        paid: false,
        paymentStatus: typeof paymentStatus === 'string' ? paymentStatus : undefined,
      };
    }

    const paymentId = readText(response, 'paymentId');
    const currency = readText(response, 'currency');
    const basketId = readText(response, 'basketId');
    const price = readPrice(response, 'price');
    const paidPrice = readPrice(response, 'paidPrice');
    // The conversation id and the token come from the request, not from the response.
    // An answer that belongs to another payment then fails the check as well.
    this.verify(response, [
      paymentStatus,
      paymentId,
      currency,
      basketId,
      input.conversationId,
      paidPrice,
      price,
      input.token,
    ]);
    const { fraudStatus } = response;
    if (fraudStatus !== 1 && fraudStatus !== 0 && fraudStatus !== -1) {
      throw new IyzicoUnknownResultError('iyzico sent an unknown fraudStatus');
    }
    return { paid: true, paymentId, basketId, currency, price, paidPrice, fraudStatus };
  }

  /**
   * Refunds an amount of a payment. iyzico does not detect repeated refund requests, so
   * this is never retried automatically.
   */
  async refund(input: RefundInput): Promise<RefundResult> {
    const response = await this.post('/v2/payment/refund', { ...input });
    this.verify(response, [
      input.paymentId,
      normalizePrice(input.price),
      input.currency,
      input.conversationId,
    ]);
    const { refundHostReference } = response;
    return {
      paymentId: input.paymentId,
      refundHostReference:
        typeof refundHostReference === 'string' ? refundHostReference : undefined,
    };
  }

  private verify(response: JsonObject, values: string[]): void {
    if (!isValidSignature(this.options.secretKey, values, response.signature)) {
      throw new IyzicoUnknownResultError('The signature of the iyzico response is not valid');
    }
  }

  private async post(path: string, payload: JsonObject): Promise<JsonObject> {
    const body = JSON.stringify(payload);
    const randomKey = randomUUID();
    let status: number;
    let text: string;
    try {
      const response = await fetch(this.baseUrl + path, {
        method: 'POST',
        headers: {
          Authorization: createAuthorizationHeader({
            apiKey: this.options.apiKey,
            secretKey: this.options.secretKey,
            randomKey,
            path,
            body,
          }),
          'Content-Type': 'application/json',
          'x-iyzi-rnd': randomKey,
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
      });
      status = response.status;
      text = await response.text();
    } catch (cause) {
      throw new IyzicoUnknownResultError(`No response from iyzico (${path})`, { cause });
    }

    const json = parseObject(text);
    if (status >= 500 || !json) {
      throw new IyzicoUnknownResultError(`Unexpected response from iyzico (${path}, ${status})`);
    }
    if (json.status === 'failure') {
      const { errorCode, errorMessage } = json;
      throw new IyzicoApiError(
        typeof errorMessage === 'string' ? errorMessage : 'iyzico refused the request',
        typeof errorCode === 'string' ? errorCode : undefined,
      );
    }
    if (json.status !== 'success') {
      throw new IyzicoUnknownResultError(`Unexpected response from iyzico (${path}, ${status})`);
    }
    return json;
  }
}

function parseObject(text: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as JsonObject) : undefined;
  } catch {
    return undefined;
  }
}

function readText(response: JsonObject, field: string): string {
  const value = response[field];
  if (typeof value !== 'string' || value === '') {
    throw new IyzicoUnknownResultError(`The iyzico response has no ${field}`);
  }
  return value;
}

function readPrice(response: JsonObject, field: string): string {
  const value = response[field];
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new IyzicoUnknownResultError(`The iyzico response has no ${field}`);
  }
  return normalizePrice(value);
}
