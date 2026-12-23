import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  ActiveOrderService,
  ConfigService,
  EntityHydrator,
  Injector,
  isGraphQlErrorResult,
  LanguageCode,
  Logger,
  Order,
  OrderService,
  PaymentMethod,
  PaymentMethodService,
  Refund,
  totalCoveredByPayments,
  TransactionalConnection,
} from '@vendure/core';
import type { CreateRefundResult, ID, Payment, RequestContext } from '@vendure/core';

import { IyzicoApiError, IyzicoUnknownResultError } from './client/errors';
import { IyzicoClient } from './client/iyzico-client';
import type { IyzicoCurrency, PaidCheckoutForm } from './client/types';
import { HANDLER_CODE, IYZICO_PLUGIN_OPTIONS, loggerCtx } from './constants';
import { buildCheckoutForm, IyzicoOrderError } from './order/build-checkout-form';
import { formatHundredths, fromDecimal, toHundredths } from './order/money';
import type { IyzicoPaymentMetadata, IyzicoPluginOptions } from './types';

export type CreatePaymentResult =
  | { __typename: 'IyzicoPaymentPage'; url: string }
  | {
      __typename: 'IyzicoPaymentError';
      code: 'ORDER_STATE' | 'PAYMENT_METHOD' | 'ORDER_DETAILS' | 'PROVIDER';
      message: string;
    };

/** `pending` means that iyzico is still reviewing the payment, or that it didn't answer. */
export type PaymentOutcome = 'success' | 'failure' | 'pending';

/** iyzico error code: the payment was cancelled before. */
const ALREADY_CANCELLED = '5088';

type StoredArgs = PaymentMethod['handler']['args'];

interface HandlerArgs {
  apiKey: string;
  secretKey: string;
  sandbox: boolean;
}

@Injectable()
export class IyzicoService {
  constructor(
    private readonly activeOrderService: ActiveOrderService,
    private readonly configService: ConfigService,
    private readonly connection: TransactionalConnection,
    private readonly entityHydrator: EntityHydrator,
    private readonly orderService: OrderService,
    private readonly paymentMethodService: PaymentMethodService,
    private readonly moduleRef: ModuleRef,
    @Inject(IYZICO_PLUGIN_OPTIONS) private readonly options: IyzicoPluginOptions,
  ) {}

  async createPayment(ctx: RequestContext, methodCode?: string): Promise<CreatePaymentResult> {
    const activeOrder = await this.activeOrderService.getActiveOrder(ctx, undefined);
    if (activeOrder?.state !== 'ArrangingPayment') {
      return paymentError('ORDER_STATE', 'The order must be in the ArrangingPayment state');
    }
    const order = await this.orderService.findOne(ctx, activeOrder.id);
    if (!order) {
      return paymentError('ORDER_STATE', 'The order was not found');
    }
    await this.entityHydrator.hydrate(ctx, order, { relations: ['payments', 'surcharges'] });

    const method = await this.findEligibleMethod(ctx, order, methodCode);
    if (!method) {
      return paymentError('PAYMENT_METHOD', 'No iyzico payment method is available');
    }

    try {
      const identityNumber = await this.options.getIdentityNumber(
        ctx,
        order,
        new Injector(this.moduleRef),
      );
      const form = buildCheckoutForm(order, {
        amount: order.totalWithTax - totalCoveredByPayments(order),
        precision: this.moneyPrecision,
        identityNumber: identityNumber ?? '',
        conversationId: randomUUID(),
        callbackUrl: [
          this.options.vendureHost,
          'iyzico/callback',
          encodeURIComponent(ctx.channel.token),
          method.id,
          encodeURIComponent(order.code),
        ].join('/'),
        // Only an explicit "false" turns it off, so that a missing value stays safe.
        require3DSecure: readArg(method.handler.args, 'require3DSecure') !== 'false',
        locale: ctx.languageCode === LanguageCode.tr ? 'tr' : 'en',
        ...(ctx.req?.ip ? { ip: ctx.req.ip } : {}),
      });
      const { paymentPageUrl } = await this.createClient(
        readArgs(method.handler.args),
      ).initializeCheckoutForm(form);
      return { __typename: 'IyzicoPaymentPage', url: paymentPageUrl };
    } catch (error) {
      if (error instanceof IyzicoOrderError) {
        return paymentError('ORDER_DETAILS', error.message);
      }
      if (error instanceof IyzicoApiError || error instanceof IyzicoUnknownResultError) {
        Logger.error(
          `Could not open a payment page for order ${order.code}: ${describe(error)}`,
          loggerCtx,
        );
        return paymentError('PROVIDER', 'iyzico could not start the payment');
      }
      throw error;
    }
  }

  /**
   * Asks iyzico for the result behind a token and records it. This is safe to call any
   * number of times, and with tokens from an untrusted source.
   *
   * @throws IyzicoUnknownResultError if iyzico didn't give a trustworthy answer.
   */
  async processToken(
    ctx: RequestContext,
    methodId: ID,
    token: string,
  ): Promise<{ outcome: PaymentOutcome; orderCode?: string }> {
    const method = await this.findMethod(ctx, methodId);
    if (!method) {
      return { outcome: 'failure' };
    }
    const client = this.createClient(readArgs(method.handler.args));
    let form;
    try {
      // iyzico returns the conversation id of this request, not that of the payment page.
      form = await client.retrieveCheckoutForm({ conversationId: randomUUID(), token });
    } catch (error) {
      if (error instanceof IyzicoApiError) {
        Logger.verbose(`Payment page without a payment: ${describe(error)}`, loggerCtx);
        return { outcome: 'failure' };
      }
      throw error;
    }
    if (!form.paid) {
      return { outcome: 'failure' };
    }
    return {
      outcome: await this.recordPayment(ctx, method, token, form),
      orderCode: form.basketId,
    };
  }

  getRedirectUrl(method: PaymentMethod, orderCode: string, outcome: PaymentOutcome): string {
    const url = new URL(readArg(method.handler.args, 'redirectUrl'));
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${encodeURIComponent(orderCode)}`;
    url.searchParams.set('payment', outcome);
    return url.href;
  }

  async findMethod(ctx: RequestContext, id: ID): Promise<PaymentMethod | undefined> {
    const method = await this.connection.findOneInChannel(ctx, PaymentMethod, id, ctx.channelId);
    return method?.handler.code === HANDLER_CODE ? method : undefined;
  }

  async getFraudStatus(payment: Payment, args: HandlerArgs): Promise<1 | 0 | -1 | undefined> {
    const { token } = payment.metadata as Partial<IyzicoPaymentMetadata>;
    if (!token) {
      return undefined;
    }
    const form = await this.createClient(args).retrieveCheckoutForm({
      conversationId: randomUUID(),
      token,
    });
    return form.paid && form.paymentId === payment.transactionId ? form.fraudStatus : undefined;
  }

  /**
   * Refunds a whole payment.
   *
   * This never throws for an expected problem. Vendure can split one refund over several
   * payments, and an error for the second one would undo the record of the first one, whose
   * money is already on its way back.
   */
  async refund(
    ctx: RequestContext,
    order: Order,
    payment: Payment,
    amount: number,
    args: HandlerArgs,
  ): Promise<CreateRefundResult> {
    const failed = (errorMessage: string, errorCode?: string): CreateRefundResult => {
      Logger.warn(
        `Refund of iyzico payment ${payment.transactionId} failed: ${errorMessage}`,
        loggerCtx,
      );
      return { state: 'Failed', metadata: { errorMessage, ...(errorCode ? { errorCode } : {}) } };
    };

    if (amount !== payment.amount) {
      return failed('Only the full amount of an iyzico payment can be refunded');
    }
    // Vendure checks the refundable amount without a lock. If two refunds are created at the
    // same time, the second one waits here and then sees the first one.
    await this.lockOrder(ctx, order.code);
    const refunds = await this.connection
      .getRepository(ctx, Refund)
      .find({ where: { payment: { id: payment.id } } });
    if (refunds.some((refund) => refund.state !== 'Failed')) {
      return failed('This payment already has a refund');
    }

    try {
      const { refundHostReference } = await this.createClient(args).refund({
        conversationId: randomUUID(),
        paymentId: payment.transactionId,
        price: formatHundredths(toHundredths(payment.amount, this.moneyPrecision)),
        currency: order.currencyCode as IyzicoCurrency,
      });
      return {
        state: 'Settled',
        ...(refundHostReference ? { transactionId: refundHostReference } : {}),
      };
    } catch (error) {
      if (error instanceof IyzicoApiError) {
        if (error.errorCode === ALREADY_CANCELLED) {
          // Somebody has already cancelled the payment in the iyzico panel.
          return { state: 'Settled', metadata: { note: error.message } };
        }
        return failed(error.message, error.errorCode);
      }
      if (error instanceof IyzicoUnknownResultError) {
        const errorMessage = 'iyzico did not confirm the refund. Check it in the iyzico panel';
        Logger.error(`${errorMessage}: payment ${payment.transactionId}`, loggerCtx);
        // A pending refund stops Vendure from refunding the payment a second time.
        return { state: 'Pending', metadata: { errorMessage } };
      }
      throw error;
    }
  }

  private async recordPayment(
    outerCtx: RequestContext,
    method: PaymentMethod,
    token: string,
    form: PaidCheckoutForm,
  ): Promise<PaymentOutcome> {
    return this.connection.withTransaction(outerCtx, async (ctx) => {
      const notRecorded = (reason: string): PaymentOutcome => {
        // The customer has paid, so somebody has to look at this.
        Logger.error(
          `iyzico payment ${form.paymentId} (${form.paidPrice} ${form.currency}) for order ` +
            `${form.basketId} was paid but not added to the order: ${reason}`,
          loggerCtx,
        );
        return 'pending';
      };

      // The callback and the notification often arrive together. The second one waits here
      // until the first one is committed, and then finds its payment below.
      const order = await this.lockOrder(ctx, form.basketId);
      if (!order) {
        return notRecorded('the order does not exist');
      }
      const payments = await this.orderService.getOrderPayments(ctx, order.id);
      const existing = payments.find((payment) => payment.transactionId === form.paymentId);
      if (existing) {
        return this.updatePayment(ctx, existing, form);
      }
      if (String(order.currencyCode) !== form.currency) {
        return notRecorded(`the order currency is ${order.currencyCode}`);
      }

      if (order.state !== 'ArrangingPayment' && order.state !== 'ArrangingAdditionalPayment') {
        const result = await this.orderService.transitionToState(ctx, order.id, 'ArrangingPayment');
        if (isGraphQlErrorResult(result)) {
          return notRecorded(result.transitionError);
        }
      }

      const metadata: IyzicoPaymentMetadata = {
        paymentId: form.paymentId,
        token,
        amount: fromDecimal(form.paidPrice, this.moneyPrecision),
        fraudStatus: form.fraudStatus,
      };
      const addPayment = () =>
        this.orderService.addPaymentToOrder(ctx, order.id, {
          method: method.code,
          metadata: { ...metadata },
        });
      let result = await addPayment();
      if (
        isGraphQlErrorResult(result) &&
        result.__typename === 'CouponRemovedDuringCheckoutError'
      ) {
        // Vendure has removed an expired coupon and wants the customer to confirm the new
        // total. The customer has already paid, so the payment still has to be recorded.
        result = await addPayment();
      }
      if (isGraphQlErrorResult(result)) {
        if (result.__typename === 'PaymentDeclinedError') {
          return 'failure';
        }
        return notRecorded(result.message);
      }
      return form.fraudStatus === 1 ? 'success' : 'pending';
    });
  }

  /** Applies the result of a review to a payment that is already recorded. */
  private async updatePayment(
    ctx: RequestContext,
    payment: Payment,
    form: PaidCheckoutForm,
  ): Promise<PaymentOutcome> {
    if (payment.state === 'Authorized' && form.fraudStatus !== 0) {
      const result =
        form.fraudStatus === 1
          ? await this.orderService.settlePayment(ctx, payment.id)
          : await this.orderService.cancelPayment(ctx, payment.id);
      if (isGraphQlErrorResult(result)) {
        Logger.error(
          `Could not update iyzico payment ${form.paymentId}: ${result.message}`,
          loggerCtx,
        );
        return 'pending';
      }
    }
    return form.fraudStatus === 1 ? 'success' : form.fraudStatus === 0 ? 'pending' : 'failure';
  }

  private async lockOrder(ctx: RequestContext, code: string): Promise<Order | null | undefined> {
    const { type } = this.connection.rawConnection.options;
    // SQLite has no row locks. It is only used for development.
    const supportsLocks = !['sqljs', 'sqlite', 'better-sqlite3'].includes(type);
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code },
      ...(supportsLocks ? { lock: { mode: 'pessimistic_write' } } : {}),
    });
    return order && this.connection.findOneInChannel(ctx, Order, order.id, ctx.channelId);
  }

  private async findEligibleMethod(
    ctx: RequestContext,
    order: Order,
    code: string | undefined,
  ): Promise<PaymentMethod | undefined> {
    const quotes = await this.paymentMethodService.getEligiblePaymentMethods(ctx, order);
    for (const quote of quotes) {
      if (quote.isEligible && (!code || quote.code === code)) {
        const method = await this.findMethod(ctx, quote.id);
        if (method) return method;
      }
    }
    return undefined;
  }

  private createClient(args: HandlerArgs): IyzicoClient {
    const defaultUrl = args.sandbox ? 'https://sandbox-api.iyzipay.com' : 'https://api.iyzipay.com';
    return new IyzicoClient({
      apiKey: args.apiKey,
      secretKey: args.secretKey,
      baseUrl: this.options.apiUrl ?? defaultUrl,
    });
  }

  private get moneyPrecision(): number {
    return this.configService.entityOptions.moneyStrategy.precision ?? 2;
  }
}

function readArg(args: StoredArgs, name: string): string {
  return args.find((arg) => arg.name === name)?.value ?? '';
}

function readArgs(args: StoredArgs): HandlerArgs {
  return {
    apiKey: readArg(args, 'apiKey'),
    secretKey: readArg(args, 'secretKey'),
    sandbox: readArg(args, 'sandbox') === 'true',
  };
}

function paymentError(
  code: Extract<CreatePaymentResult, { __typename: 'IyzicoPaymentError' }>['code'],
  message: string,
): CreatePaymentResult {
  return { __typename: 'IyzicoPaymentError', code, message };
}

function describe(error: IyzicoApiError | IyzicoUnknownResultError): string {
  return error instanceof IyzicoApiError
    ? `${error.message} (${error.errorCode ?? 'no error code'})`
    : error.message;
}
