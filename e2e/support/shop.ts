import type { SimpleGraphQLClient } from '@vendure/testing';
import { gql } from 'graphql-tag';

import { SECRET_KEY } from './fake-iyzico';

export const customer = {
  firstName: 'Ayşe',
  lastName: 'Yılmaz',
  phoneNumber: '+905350000000' as string | undefined,
};

let customerNumber = 0;

export async function addItem(shop: SimpleGraphQLClient, sku: string, quantity: number) {
  const { search } = await shop.query<{
    search: { items: { variants: { id: string; sku: string }[] }[] };
  }>(gql`
    {
      search: products {
        items {
          variants {
            id
            sku
          }
        }
      }
    }
  `);
  const variant = search.items.flatMap((item) => item.variants).find((v) => v.sku === sku);
  await shop.query(
    gql`
      mutation ($id: ID!, $quantity: Int!) {
        addItemToOrder(productVariantId: $id, quantity: $quantity) {
          __typename
        }
      }
    `,
    { id: variant!.id, quantity },
  );
}

export async function applyCoupon(shop: SimpleGraphQLClient, code: string) {
  await shop.query(
    gql`
      mutation ($code: String!) {
        applyCouponCode(couponCode: $code) {
          __typename
        }
      }
    `,
    { code },
  );
}

/** Creates an order of a new guest, with 2 coffees, shipping and an address. */
export async function createOrder(
  shop: SimpleGraphQLClient,
  changes: Partial<typeof customer> = {},
) {
  await shop.asAnonymousUser();
  await addItem(shop, 'KAHVE', 2);
  const { eligibleShippingMethods } = await shop.query<{
    eligibleShippingMethods: { id: string }[];
  }>(gql`
    {
      eligibleShippingMethods {
        id
      }
    }
  `);
  const { setOrderShippingMethod } = await shop.query<{ setOrderShippingMethod: { code: string } }>(
    gql`
      mutation ($customer: CreateCustomerInput!, $shipping: [ID!]!) {
        setCustomerForOrder(input: $customer) {
          __typename
        }
        setOrderShippingAddress(
          input: {
            fullName: "Ayşe Yılmaz"
            streetLine1: "Moda Cad. 1"
            city: "İstanbul"
            countryCode: "TR"
          }
        ) {
          __typename
        }
        setOrderShippingMethod(shippingMethodId: $shipping) {
          ... on Order {
            code
          }
        }
      }
    `,
    {
      customer: { ...customer, ...changes, emailAddress: `test${++customerNumber}@example.com` },
      shipping: [eligibleShippingMethods[0]!.id],
    },
  );
  return setOrderShippingMethod.code;
}

export async function transitionTo(shop: SimpleGraphQLClient, state: string) {
  const { transitionOrderToState } = await shop.query<{
    transitionOrderToState: { state?: string; transitionError?: string };
  }>(
    gql`
      mutation ($state: String!) {
        transitionOrderToState(state: $state) {
          ... on Order {
            state
          }
          ... on OrderStateTransitionError {
            transitionError
          }
        }
      }
    `,
    { state },
  );
  if (transitionOrderToState.state !== state) {
    throw new Error(transitionOrderToState.transitionError);
  }
}

export async function createIyzicoPayment(shop: SimpleGraphQLClient) {
  const { createIyzicoPayment: result } = await shop.query<{
    createIyzicoPayment: { url?: string; code?: string; message?: string };
  }>(gql`
    mutation {
      createIyzicoPayment {
        ... on IyzicoPaymentPage {
          url
        }
        ... on IyzicoPaymentError {
          code
          message
        }
      }
    }
  `);
  return result;
}

export interface OrderState {
  id: string;
  state: string;
  totalWithTax: number;
  payments: {
    id: string;
    state: string;
    amount: number;
    transactionId: string;
    errorMessage: string | null;
  }[];
}

export async function getOrder(admin: SimpleGraphQLClient, code: string): Promise<OrderState> {
  const { orders } = await admin.query<{ orders: { items: OrderState[] } }>(
    gql`
      query ($code: String!) {
        orders(options: { filter: { code: { eq: $code } } }) {
          items {
            id
            state
            totalWithTax
            payments {
              id
              state
              amount
              transactionId
              errorMessage
            }
          }
        }
      }
    `,
    { code },
  );
  return orders.items[0]!;
}

export async function createPaymentMethod(admin: SimpleGraphQLClient) {
  await admin.query(
    gql`
      mutation ($args: [ConfigArgInput!]!) {
        createPaymentMethod(
          input: {
            code: "kart"
            enabled: true
            handler: { code: "iyzico", arguments: $args }
            translations: [{ languageCode: en, name: "Kart" }]
          }
        ) {
          id
        }
      }
    `,
    {
      args: [
        { name: 'apiKey', value: 'fake-api-key' },
        { name: 'secretKey', value: SECRET_KEY },
        { name: 'sandbox', value: 'true' },
        { name: 'redirectUrl', value: 'https://shop.test/checkout/result/?lang=tr' },
      ],
    },
  );
}

/** Opens a payment page for the active order and returns its token. */
export async function openPaymentPage(shop: SimpleGraphQLClient): Promise<string> {
  const { url } = await createIyzicoPayment(shop);
  return new URL(url!).searchParams.get('token')!;
}

export async function startPayment(shop: SimpleGraphQLClient) {
  const code = await createOrder(shop);
  await transitionTo(shop, 'ArrangingPayment');
  return { code, token: await openPaymentPage(shop) };
}

/** Returns to the shop the way a browser does, with a form post. */
export async function postCallback(url: string, token: string) {
  const response = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ token }),
    redirect: 'manual',
  });
  return { status: response.status, location: response.headers.get('location') };
}
