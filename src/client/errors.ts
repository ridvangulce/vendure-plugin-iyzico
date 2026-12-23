/** iyzico answered that the request failed. */
export class IyzicoApiError extends Error {
  override readonly name = 'IyzicoApiError';

  constructor(
    message: string,
    readonly errorCode: string | undefined,
  ) {
    super(message);
  }
}

/**
 * There is no trustworthy answer: a timeout, a dropped connection, a server error or a
 * response with a wrong signature. iyzico may have processed the request, so a refund
 * must not be sent again without checking it first.
 */
export class IyzicoUnknownResultError extends Error {
  override readonly name = 'IyzicoUnknownResultError';
}
