import { LanguageCode } from '@vendure/core';
import type { InitialData } from '@vendure/core';

export const initialData: InitialData = {
  defaultLanguage: LanguageCode.en,
  defaultZone: 'Turkey',
  countries: [{ name: 'Turkey', code: 'TR', zone: 'Turkey' }],
  taxRates: [{ name: 'Standard Tax', percentage: 20 }],
  shippingMethods: [{ name: 'Standard Shipping', price: 5000 }],
  paymentMethods: [],
  collections: [],
};
