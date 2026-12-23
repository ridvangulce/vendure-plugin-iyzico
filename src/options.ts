import type { IyzicoPluginOptions } from './types';

/** Checks the options at startup, so a typo doesn't first show up during a payment. */
export function resolveOptions(options: IyzicoPluginOptions): IyzicoPluginOptions {
  let url: URL;
  try {
    url = new URL(options.vendureHost);
  } catch {
    throw new Error(`IyzicoPlugin: vendureHost is not a valid URL: "${options.vendureHost}"`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('IyzicoPlugin: vendureHost must start with https:// or http://');
  }
  if (url.search || url.hash) {
    throw new Error('IyzicoPlugin: vendureHost must not contain a query string or a hash');
  }
  return { ...options, vendureHost: url.href.replace(/\/+$/, '') };
}
