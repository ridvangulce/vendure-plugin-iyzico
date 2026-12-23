import type { Order } from '@vendure/core';

import type {
  InitializeCheckoutFormInput,
  IyzicoAddress,
  IyzicoBasketItem,
  IyzicoBuyer,
  IyzicoCurrency,
  IyzicoLocale,
} from '../client/types';

import { allocate } from './allocate';
import { formatHundredths, toHundredths } from './money';

const CURRENCIES: readonly string[] = ['TRY', 'USD', 'EUR', 'GBP', 'NOK', 'CHF'];

/** The order cannot be paid with iyzico as it is, for example because the phone is missing. */
export class IyzicoOrderError extends Error {
  override readonly name = 'IyzicoOrderError';
}

export interface BuildCheckoutFormOptions {
  /** The amount to pay, in the units of the MoneyStrategy. */
  amount: number;
  /** Precision of the MoneyStrategy. */
  precision: number;
  identityNumber: string;
  conversationId: string;
  callbackUrl: string;
  require3DSecure: boolean;
  locale: IyzicoLocale;
  ip?: string;
}

/**
 * Creates the iyzico request for an order, as loaded by `OrderService.findOne()` without
 * custom relations.
 */
export function buildCheckoutForm(
  order: Order,
  options: BuildCheckoutFormOptions,
): InitializeCheckoutFormInput {
  if (!CURRENCIES.includes(order.currencyCode)) {
    throw new IyzicoOrderError(`iyzico does not support the currency ${order.currencyCode}`);
  }
  const total = toHundredths(options.amount, options.precision);
  if (total <= 0) {
    throw new IyzicoOrderError('There is nothing to pay for this order');
  }

  const missing = new Set<string>();
  const required = (value: string | null | undefined, field: string): string => {
    const text = value?.trim();
    if (!text) {
      missing.add(field);
      return '';
    }
    return text;
  };

  const shippingAddress = order.shippingAddress?.streetLine1 ? order.shippingAddress : undefined;
  const billingAddress = order.billingAddress?.streetLine1 ? order.billingAddress : shippingAddress;

  const toAddress = (address: Order['shippingAddress'] | undefined): IyzicoAddress => ({
    contactName: required(address?.fullName || customerName(order), 'address name'),
    address: required(
      [address?.streetLine1, address?.streetLine2].filter(Boolean).join(' '),
      'address',
    ),
    city: required(address?.city || address?.province, 'city'),
    country: required(address?.country || address?.countryCode, 'country'),
    ...(address?.postalCode ? { zipCode: address.postalCode } : {}),
  });

  const billing = toAddress(billingAddress);
  const { customer } = order;
  const buyer: IyzicoBuyer = {
    id: required(customer && String(customer.id), 'customer'),
    name: required(customer?.firstName, 'first name'),
    surname: required(customer?.lastName, 'last name'),
    identityNumber: required(options.identityNumber, 'identity number'),
    email: required(customer?.emailAddress, 'email'),
    gsmNumber: required(
      customer?.phoneNumber || billingAddress?.phoneNumber || shippingAddress?.phoneNumber,
      'phone number',
    ),
    registrationAddress: billing.address,
    city: billing.city,
    country: billing.country,
    ...(billing.zipCode ? { zipCode: billing.zipCode } : {}),
    ...(options.ip ? { ip: options.ip } : {}),
  };
  const shipping = shippingAddress && toAddress(shippingAddress);

  if (missing.size > 0) {
    throw new IyzicoOrderError(`iyzico needs more order details: ${[...missing].join(', ')}`);
  }

  const price = formatHundredths(total);
  return {
    conversationId: options.conversationId,
    basketId: order.code,
    locale: options.locale,
    price,
    paidPrice: price,
    currency: order.currencyCode as IyzicoCurrency,
    callbackUrl: options.callbackUrl,
    enabledInstallments: [1],
    forceThreeDS: options.require3DSecure ? 1 : 0,
    buyer,
    ...(shipping ? { shippingAddress: shipping } : {}),
    billingAddress: billing,
    basketItems: buildBasketItems(order, total, shipping ? 'PHYSICAL' : 'VIRTUAL'),
  };
}

function customerName(order: Order): string {
  return [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ');
}

/**
 * iyzico rejects free items, and a basket whose items don't add up to the price. The total
 * is therefore split over the items in proportion to their prices. This changes nothing
 * for most orders. It matters for rounding differences, negative surcharges and orders
 * that are partly paid in another way.
 */
function buildBasketItems(
  order: Order,
  total: number,
  productType: IyzicoBasketItem['itemType'],
): IyzicoBasketItem[] {
  const items = [
    ...order.lines.map((line) => ({
      id: `line-${line.id}`,
      name: `${line.quantity} x ${line.productVariant.name}`,
      category1: 'Product',
      itemType: productType,
      weight: line.proratedLinePriceWithTax,
    })),
    ...order.shippingLines.map((line) => ({
      id: `shipping-${line.id}`,
      name: 'Shipping',
      category1: 'Shipping',
      itemType: 'VIRTUAL' as const,
      weight: line.discountedPriceWithTax,
    })),
    ...order.surcharges.map((surcharge) => ({
      id: `surcharge-${surcharge.id}`,
      name: surcharge.description || 'Surcharge',
      category1: 'Surcharge',
      itemType: 'VIRTUAL' as const,
      weight: surcharge.priceWithTax,
    })),
  ].filter((item) => item.weight > 0);

  if (items.length === 0) {
    throw new IyzicoOrderError('The order has no items with a price');
  }
  const prices = allocate(
    total,
    items.map((item) => item.weight),
  );
  return items.flatMap(({ id, name, category1, itemType }, index) => {
    const price = prices[index] ?? 0;
    return price > 0 ? [{ id, name, category1, itemType, price: formatHundredths(price) }] : [];
  });
}
