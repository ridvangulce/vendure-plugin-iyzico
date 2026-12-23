# vendure-plugin-iyzico

Accept [iyzico](https://www.iyzico.com) payments in a [Vendure](https://vendure.io) shop.

Customers pay on the page hosted by iyzico, so card data never reaches your server. The plugin asks iyzico for every result and never trusts what the browser or a notification says.

> **Not on npm yet.** Payments and refunds have been tested in the iyzico sandbox. [Payment notifications](#payment-notifications) have only been tested with a stand-in for iyzico, and no shop uses the plugin in production yet. You can already try the [example shop](#try-the-example-shop).

- 3D Secure, required by default
- [Payment notifications](#payment-notifications), so an order is completed even if the customer closes the browser after paying
- Full refunds from the Vendure dashboard
- Discounts, shipping and surcharges are sent to iyzico so that the basket always adds up

Not supported yet: installments, partial refunds, saved cards, subscriptions and marketplace payouts.

## Requirements

- Vendure 3.9 or newer
- Node.js 22.12 or newer
- An iyzico merchant account, or a free [sandbox account](https://sandbox-merchant.iyzipay.com/auth/register)

## Try the example shop

You need Docker and the API keys of a sandbox account.

```bash
git clone https://github.com/ridvangulce/vendure-plugin-iyzico.git
cd vendure-plugin-iyzico
cp .env.example .env
```

Write your two sandbox keys into `.env`, then start the shop. The first start takes a few minutes.

```bash
docker compose -f example/docker-compose.yml up --build
```

1. Open <http://localhost:3000/shop>, add a product and choose **Pay with iyzico**.
2. Pay with the test card `5528 7900 0000 0008`, any future date and any CVC. The 3D Secure page shows the code to enter.
3. Open <http://localhost:3000/dashboard> (`superadmin` / `superadmin`) and choose **Refund & Cancel** in the menu of the order. Select every item and the shipping, because only full refunds are supported.

iyzico lists [more test cards](https://docs.iyzico.com/en/add-ons/test-cards), including cards that are declined. To remove the example and its data:

```bash
docker compose -f example/docker-compose.yml down --volumes --rmi local
```

## Installation

```bash
npm install vendure-plugin-iyzico
```

Add the plugin to your Vendure config:

```ts
import { IyzicoPlugin } from 'vendure-plugin-iyzico';

export const config: VendureConfig = {
  plugins: [
    IyzicoPlugin.init({
      // Public address of the Vendure server
      vendureHost: 'https://api.my-shop.com',
      getIdentityNumber: (ctx, order) => order.customFields.identityNumber,
    }),
  ],
};
```

iyzico requires the national identity number of the customer, and Vendure has no field for it. `getIdentityNumber` returns it from wherever your shop keeps it. In this example that is a [custom field](https://docs.vendure.io/guides/developer-guide/custom-fields/) of the order that you have to add yourself. The plugin doesn't store or log the number. If it is missing, the payment doesn't start.

Then create a payment method in the dashboard with the **iyzico payment page** handler:

| Setting           | Value                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| API key           | From the iyzico merchant panel                                                              |
| Secret key        | From the iyzico merchant panel. Vendure stores it in its database                           |
| Use the sandbox   | On while testing, off for real payments                                                     |
| Require 3D Secure | On by default. If you turn it off, customers decide on the payment page                     |
| Redirect URL      | Page of your storefront for returning customers, such as `https://my-shop.com/order/result` |

### Payment notifications

iyzico also reports payments to your server directly. This completes the order if the customer never returns to the shop. In the iyzico merchant panel, set the notification address to:

```
https://api.my-shop.com/iyzico/webhook/<channel token>/<payment method id>
```

The channel token is on the page of the channel in the dashboard. The payment method id is the number in the address of its page, as in `/payment-methods/1`. The server must be reachable from the internet over HTTPS.

## Storefront

Move the order to `ArrangingPayment`, then ask for a payment page and send the customer to its `url`:

```graphql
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
```

The order needs a customer with a name, email and phone number, and a shipping address. Otherwise you get the code `ORDER_DETAILS` and a message that names what is missing.

| Error code       | Meaning                                                  |
| ---------------- | -------------------------------------------------------- |
| `ORDER_STATE`    | There is no active order in the `ArrangingPayment` state |
| `PAYMENT_METHOD` | No enabled iyzico payment method fits the order          |
| `ORDER_DETAILS`  | The order lacks something that iyzico requires           |
| `PROVIDER`       | iyzico refused the request or didn't answer              |

After paying, the customer returns to `<redirect URL>/<order code>?payment=<result>`:

| Result    | Meaning                                                             |
| --------- | ------------------------------------------------------------------- |
| `success` | The payment is part of the order                                    |
| `pending` | iyzico is reviewing the payment, or the result is not known yet     |
| `failure` | The payment failed. The order stays open, so the customer can retry |

Anyone can type this address, so read the state of the order from Vendure before you show it as paid. [storefront.html](example/storefront.html) shows the whole flow without a framework.

## Good to know

- **Payments under review:** iyzico can hold a payment for a fraud review. It is `Authorized` in Vendure, and you can only settle it after iyzico approved it.
- **Refunds:** Only the full amount of a payment can be refunded. If a refund fails, the dashboard only shows a general error. The reason is in the server log.
- **Refunds without an answer:** If iyzico doesn't answer, the refund stays `Pending` and Vendure doesn't send a second one. Check it in the iyzico panel, then settle it in Vendure.
- **Changed orders:** If an order becomes more expensive while the customer is paying, the plugin records what was really paid and the order stays open for the rest.
- **SQLite:** Use PostgreSQL or MySQL in production. SQLite can't lock an order, so simultaneous notifications are not protected there.

## Development

```bash
npm install
npm test
npm run test:e2e
```

`npm run test:e2e` starts a real Vendure server with an in-memory database and a stand-in for the iyzico API, so it needs no other services. The tests for requests that arrive at the same time need PostgreSQL:

```bash
docker run -d --rm --name iyzico-e2e -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:17-alpine
DB=postgres npm run test:e2e
```

## License

MIT. This is a community plugin and is not affiliated with iyzico or Vendure.
