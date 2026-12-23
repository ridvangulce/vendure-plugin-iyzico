import path from 'node:path';

import { mergeConfig } from '@vendure/core';
import {
  createTestEnvironment,
  PostgresInitializer,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';

import { IyzicoPlugin } from '../../src';

import { initialData } from './initial-data';

registerInitializer('sqljs', new SqljsInitializer(path.join(__dirname, '../__data__')));
registerInitializer('postgres', new PostgresInitializer());

export const usesPostgres = process.env.DB === 'postgres';

/** The tests use SQLite in memory by default, and PostgreSQL with `DB=postgres`. */
const database = usesPostgres
  ? {
      dbConnectionOptions: {
        type: 'postgres' as const,
        host: process.env.PGHOST ?? '127.0.0.1',
        port: Number(process.env.PGPORT ?? 5432),
        username: process.env.PGUSER ?? 'postgres',
        password: process.env.PGPASSWORD ?? 'postgres',
      },
    }
  : {};

export function createEnvironment(port: number, apiUrl?: string) {
  return createTestEnvironment(
    mergeConfig(testConfig, {
      ...database,
      apiOptions: { port },
      plugins: [
        IyzicoPlugin.init({
          vendureHost: `http://localhost:${port}/`,
          getIdentityNumber: () => '11111111111',
          ...(apiUrl ? { apiUrl } : {}),
        }),
      ],
    }),
  );
}

export const populateOptions = {
  initialData,
  productsCsvPath: path.join(__dirname, 'products.csv'),
  customerCount: 1,
};
