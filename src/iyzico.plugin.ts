import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import type { Type, VendureConfig } from '@vendure/core';

import { shopApiExtensions } from './api-extensions';
import { IYZICO_PLUGIN_OPTIONS } from './constants';
import { IyzicoController } from './iyzico.controller';
import { iyzicoPaymentHandler } from './iyzico.handler';
import { IyzicoResolver } from './iyzico.resolver';
import { IyzicoService } from './iyzico.service';
import { resolveOptions } from './options';
import type { IyzicoPluginOptions } from './types';

type RefundProcess = NonNullable<VendureConfig['paymentOptions']['refundProcess']>[number];

/**
 * Vendure creates a refund as `Pending` and then moves it to the state the handler returns. Its
 * default process has no step from `Pending` to `Pending`, so a refund without a clear answer
 * would be saved but shown as an error.
 */
const keepRefundPending: RefundProcess = {
  transitions: { Pending: { to: ['Pending'] } },
};

@VendurePlugin({
  imports: [PluginCommonModule],
  controllers: [IyzicoController],
  providers: [
    IyzicoService,
    { provide: IYZICO_PLUGIN_OPTIONS, useFactory: () => IyzicoPlugin.options },
  ],
  shopApiExtensions: { schema: shopApiExtensions, resolvers: [IyzicoResolver] },
  configuration: (config) => {
    config.paymentOptions.paymentMethodHandlers.push(iyzicoPaymentHandler);
    config.paymentOptions.refundProcess = [
      ...(config.paymentOptions.refundProcess ?? []),
      keepRefundPending,
    ];
    return config;
  },
  compatibility: '^3.9.0',
})
export class IyzicoPlugin {
  /** @internal */
  static options: IyzicoPluginOptions;

  static init(options: IyzicoPluginOptions): Type<IyzicoPlugin> {
    this.options = resolveOptions(options);
    return IyzicoPlugin;
  }
}
