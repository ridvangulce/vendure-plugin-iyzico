import type { Injector, Order, RequestContext } from '@vendure/core';

export interface IyzicoPluginOptions {
  /**
   * Public URL of the Vendure server, for example `https://api.my-shop.com`.
   * iyzico sends the customer and its notifications to this address.
   */
  vendureHost: string;
  /**
   * Returns the national identity number of the customer. iyzico requires it, but Vendure
   * has no field for it, so the shop decides where it comes from. The plugin sends the
   * number to iyzico and doesn't store or log it.
   */
  getIdentityNumber: (
    ctx: RequestContext,
    order: Order,
    injector: Injector,
  ) => string | undefined | Promise<string | undefined>;
  /** Replaces the address of the iyzico API. Only meant for tests. */
  apiUrl?: string;
}

/** What the plugin stores with a Vendure payment. It is not visible in the Shop API. */
export interface IyzicoPaymentMetadata {
  paymentId: string;
  token: string;
  /** Paid amount in the units of the MoneyStrategy. */
  amount: number;
  fraudStatus: 1 | 0 | -1;
}
