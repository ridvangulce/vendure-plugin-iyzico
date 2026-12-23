export type IyzicoCurrency = 'TRY' | 'USD' | 'EUR' | 'GBP' | 'NOK' | 'CHF';
export type IyzicoLocale = 'tr' | 'en';

/** A decimal amount as text, for example `10.5`. Text avoids floating point errors. */
export type DecimalString = string;

export interface IyzicoBuyer {
  id: string;
  name: string;
  surname: string;
  identityNumber: string;
  email: string;
  gsmNumber: string;
  registrationAddress: string;
  city: string;
  country: string;
  zipCode?: string;
  ip?: string;
}

export interface IyzicoAddress {
  contactName: string;
  address: string;
  city: string;
  country: string;
  zipCode?: string;
}

export interface IyzicoBasketItem {
  id: string;
  name: string;
  category1: string;
  category2?: string;
  itemType: 'PHYSICAL' | 'VIRTUAL';
  price: DecimalString;
}

export interface InitializeCheckoutFormInput {
  conversationId: string;
  basketId: string;
  locale?: IyzicoLocale;
  /** Must be equal to the sum of the basket items. */
  price: DecimalString;
  /** The amount the customer is charged. */
  paidPrice: DecimalString;
  currency: IyzicoCurrency;
  callbackUrl: string;
  enabledInstallments?: number[];
  /** `1` requires 3D Secure, even though the payment page still shows it as a choice. */
  forceThreeDS?: 0 | 1;
  buyer: IyzicoBuyer;
  /** Required when the basket has a `PHYSICAL` item. */
  shippingAddress?: IyzicoAddress;
  billingAddress: IyzicoAddress;
  basketItems: IyzicoBasketItem[];
}

export interface InitializeCheckoutFormResult {
  token: string;
  paymentPageUrl: string;
}

export interface RetrieveCheckoutFormInput {
  conversationId: string;
  token: string;
}

export interface PaidCheckoutForm {
  paid: true;
  paymentId: string;
  basketId: string;
  currency: string;
  price: DecimalString;
  paidPrice: DecimalString;
  /** `1`: approved, `0`: under review, `-1`: rejected. */
  fraudStatus: 1 | 0 | -1;
}

export interface UnpaidCheckoutForm {
  paid: false;
  paymentStatus: string | undefined;
}

export type RetrieveCheckoutFormResult = PaidCheckoutForm | UnpaidCheckoutForm;

export interface RefundInput {
  conversationId: string;
  paymentId: string;
  price: DecimalString;
  currency: IyzicoCurrency;
}

export interface RefundResult {
  paymentId: string;
  refundHostReference: string | undefined;
}
