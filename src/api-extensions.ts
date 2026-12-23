import { gql } from 'graphql-tag';

export const shopApiExtensions = gql`
  input CreateIyzicoPaymentInput {
    "Code of the payment method. Only needed if the shop has more than one iyzico method."
    paymentMethodCode: String
  }

  type IyzicoPaymentPage {
    "The customer must be sent to this address to pay."
    url: String!
  }

  enum IyzicoPaymentErrorCode {
    "The active order is missing or not in the ArrangingPayment state."
    ORDER_STATE
    "No iyzico payment method can be used for this order."
    PAYMENT_METHOD
    "The order can't be paid with iyzico as it is, for example because the phone is missing."
    ORDER_DETAILS
    "iyzico refused the request or didn't answer."
    PROVIDER
  }

  type IyzicoPaymentError {
    code: IyzicoPaymentErrorCode!
    message: String!
  }

  union CreateIyzicoPaymentResult = IyzicoPaymentPage | IyzicoPaymentError

  extend type Mutation {
    "Opens an iyzico payment page for the active order."
    createIyzicoPayment(input: CreateIyzicoPaymentInput): CreateIyzicoPaymentResult!
  }
`;
