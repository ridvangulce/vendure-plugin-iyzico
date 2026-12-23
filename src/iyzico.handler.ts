import { LanguageCode, PaymentMethodHandler } from '@vendure/core';
import type { CancelPaymentErrorResult, SettlePaymentErrorResult } from '@vendure/core';

import { HANDLER_CODE } from './constants';
import { IyzicoService } from './iyzico.service';
import type { IyzicoPaymentMetadata } from './types';

const text = (en: string, tr: string) => [
  { languageCode: LanguageCode.en, value: en },
  { languageCode: LanguageCode.tr, value: tr },
];

let service: IyzicoService;

export const iyzicoPaymentHandler = new PaymentMethodHandler({
  code: HANDLER_CODE,
  description: text('iyzico payment page', 'iyzico ödeme sayfası'),
  args: {
    apiKey: { type: 'string', label: text('API key', 'API anahtarı') },
    secretKey: {
      type: 'string',
      label: text('Secret key', 'Güvenlik anahtarı'),
      ui: { component: 'password-form-input' },
    },
    sandbox: {
      type: 'boolean',
      required: false,
      defaultValue: false,
      label: text('Use the iyzico sandbox', 'iyzico test ortamını kullan'),
    },
    require3DSecure: {
      type: 'boolean',
      required: false,
      defaultValue: true,
      label: text('Require 3D Secure', '3D Secure zorunlu'),
      description: text(
        'Without it, customers decide on the payment page whether to use 3D Secure.',
        'Kapalıysa 3D Secure kullanımını ödeme sayfasında müşteri seçer.',
      ),
    },
    redirectUrl: {
      type: 'string',
      label: text('Redirect URL', 'Dönüş adresi'),
      description: text(
        'Page of the storefront that the customer returns to. The order code is added to it.',
        'Müşterinin döneceği mağaza sayfası. Sonuna sipariş kodu eklenir.',
      ),
    },
  },
  init(injector) {
    service = injector.get(IyzicoService);
  },

  createPayment(ctx, order, _amount, _args, metadata) {
    // Customers can call `addPaymentToOrder` with any metadata they like. Only the plugin
    // itself, which has asked iyzico for the result, may record a payment.
    if (ctx.apiType !== 'admin') {
      throw new Error('iyzico payments must be started with the createIyzicoPayment mutation');
    }
    const payment = metadata as IyzicoPaymentMetadata;
    const result = {
      // The amount that was really paid. If the order became more expensive in the
      // meantime, Vendure keeps it open until the rest is paid.
      amount: payment.amount,
      transactionId: payment.paymentId,
      metadata: { token: payment.token, fraudStatus: payment.fraudStatus },
    };
    switch (payment.fraudStatus) {
      case 1:
        return { ...result, state: 'Settled' as const };
      case 0:
        return { ...result, state: 'Authorized' as const };
      default:
        return {
          ...result,
          state: 'Declined' as const,
          errorMessage: 'Rejected by the iyzico fraud check',
        };
    }
  },

  /** Called for payments under review. They can only be settled once iyzico approved them. */
  async settlePayment(ctx, _order, payment, args) {
    const fraudStatus = await service.getFraudStatus(payment, args);
    if (fraudStatus === 1) {
      return { success: true, metadata: { fraudStatus } };
    }
    return keepAuthorized('iyzico has not approved this payment yet');
  },

  /** The customer has already paid, so Vendure must not just forget a payment under review. */
  async cancelPayment(ctx, _order, payment, args) {
    const fraudStatus = await service.getFraudStatus(payment, args);
    if (fraudStatus === -1) {
      return { success: true, metadata: { fraudStatus } };
    }
    return keepAuthorized('Cancel this payment in the iyzico panel first');
  },

  createRefund(ctx, _input, amount, order, payment, args) {
    return service.refund(ctx, order, payment, amount, args);
  },
});

function keepAuthorized(
  errorMessage: string,
): SettlePaymentErrorResult & CancelPaymentErrorResult & { state: 'Authorized' } {
  return { success: false, state: 'Authorized', errorMessage };
}
