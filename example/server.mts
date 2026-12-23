import {
  bootstrap,
  ChannelService,
  CurrencyCode,
  JobQueueService,
  LanguageCode,
  Logger,
  PaymentMethodService,
  RequestContextService,
} from '@vendure/core';
import { populate } from '@vendure/core/cli/index.js';

import { config } from './vendure-config.ts';

const { IYZICO_API_KEY: apiKey, IYZICO_SECRET_KEY: secretKey } = process.env;
if (!apiKey || !secretKey) {
  console.error('Fill in IYZICO_API_KEY and IYZICO_SECRET_KEY in the .env file first.');
  process.exit(1);
}

const app = await bootstrap(config);
await app.get(JobQueueService).start();

const ctx = await app.get(RequestContextService).create({ apiType: 'admin' });
const paymentMethods = app.get(PaymentMethodService);

if ((await paymentMethods.findAll(ctx)).totalItems === 0) {
  // iyzico sandbox cards from Turkey can only pay in Turkish lira.
  await app.get(ChannelService).update(ctx, {
    id: ctx.channelId,
    availableCurrencyCodes: [CurrencyCode.TRY],
    defaultCurrencyCode: CurrencyCode.TRY,
  });
  await populate(
    () => Promise.resolve(app),
    {
      defaultLanguage: LanguageCode.en,
      defaultZone: 'Turkey',
      countries: [{ name: 'Turkey', code: 'TR', zone: 'Turkey' }],
      taxRates: [{ name: 'Standard Tax', percentage: 20 }],
      shippingMethods: [{ name: 'Standard Shipping', price: 5000 }],
      paymentMethods: [],
      collections: [],
    },
    'products.csv',
  );
  await paymentMethods.create(ctx, {
    code: 'iyzico',
    enabled: true,
    translations: [{ languageCode: LanguageCode.en, name: 'Card (iyzico)' }],
    handler: {
      code: 'iyzico',
      arguments: [
        { name: 'apiKey', value: apiKey },
        { name: 'secretKey', value: secretKey },
        { name: 'sandbox', value: 'true' },
        { name: 'require3DSecure', value: 'true' },
        { name: 'redirectUrl', value: 'http://localhost:3000/shop/result' },
      ],
    },
  });
}

Logger.info('Shop: http://localhost:3000/shop', 'Example');
Logger.info('Dashboard: http://localhost:3000/dashboard (superadmin / superadmin)', 'Example');
