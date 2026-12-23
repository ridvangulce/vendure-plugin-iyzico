import type { DecimalString } from '../client/types';

/**
 * Converts a Vendure amount to hundredths, the smallest unit iyzico accepts.
 * `precision` comes from the MoneyStrategy of the shop and is 2 by default.
 */
export function toHundredths(amount: number, precision: number): number {
  return Math.round(amount * 10 ** (2 - precision));
}

/** `1050` becomes `10.50`. */
export function formatHundredths(amount: number): DecimalString {
  const digits = String(amount).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Converts an iyzico amount such as `10.5` to the units of the MoneyStrategy. */
export function fromDecimal(amount: DecimalString, precision: number): number {
  return Math.round(Number(amount) * 10 ** precision);
}
