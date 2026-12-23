import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { DefaultSearchPlugin, type VendureConfig } from '@vendure/core';
import { DashboardPlugin } from '@vendure/dashboard/plugin';
import type { Request, Response } from 'express';
import { IyzicoPlugin } from 'vendure-plugin-iyzico';

const showStorefront = (_request: Request, response: Response) =>
  response.sendFile(path.resolve('storefront.html'));

export const config: VendureConfig = {
  apiOptions: {
    port: 3000,
    // The storefront has the same address as the API, so no other website needs access.
    cors: false,
    csrfPrevention: true,
    middleware: [
      { route: 'shop', handler: showStorefront },
      { route: 'shop/*path', handler: showStorefront },
    ],
  },
  authOptions: {
    // Fixed values are fine here, because the example only listens on this computer.
    superadminCredentials: { identifier: 'superadmin', password: 'superadmin' },
    cookieOptions: { secret: randomBytes(32).toString('hex') },
  },
  dbConnectionOptions: {
    type: 'postgres',
    host: 'db',
    username: 'postgres',
    password: 'postgres',
    database: 'vendure',
    // Creates the tables. Use migrations in a real shop.
    synchronize: true,
  },
  paymentOptions: { paymentMethodHandlers: [] },
  plugins: [
    // The dashboard needs a search plugin.
    DefaultSearchPlugin,
    DashboardPlugin.init({ route: 'dashboard', appDir: path.resolve('dist/dashboard') }),
    IyzicoPlugin.init({
      vendureHost: 'http://localhost:3000',
      // Works in the sandbox. A real shop must return the number of the customer.
      getIdentityNumber: () => '11111111111',
    }),
  ],
};
