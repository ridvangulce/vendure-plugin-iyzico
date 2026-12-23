import { Body, Controller, HttpCode, NotFoundException, Param, Post, Res } from '@nestjs/common';
import { ChannelService, Logger, RequestContextService } from '@vendure/core';
import type { RequestContext } from '@vendure/core';
import type { Response } from 'express';

import { IyzicoUnknownResultError } from './client/errors';
import { loggerCtx } from './constants';
import { IyzicoService } from './iyzico.service';
import type { PaymentOutcome } from './iyzico.service';

/**
 * Both routes only use the token of the request and ask iyzico for the rest, so a forged
 * request can't change an order.
 */
@Controller('iyzico')
export class IyzicoController {
  constructor(
    private readonly channelService: ChannelService,
    private readonly requestContextService: RequestContextService,
    private readonly iyzicoService: IyzicoService,
  ) {}

  /** The browser of the customer is sent here after the payment page. */
  @Post('callback/:channelToken/:methodId/:orderCode')
  async callback(
    @Param('channelToken') channelToken: string,
    @Param('methodId') methodId: string,
    @Param('orderCode') orderCode: string,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    const ctx = await this.createContext(channelToken);
    const method = await this.iyzicoService.findMethod(ctx, methodId);
    if (!method) {
      throw new NotFoundException();
    }

    let outcome: PaymentOutcome = 'failure';
    const token = readToken(body);
    if (token) {
      try {
        const result = await this.iyzicoService.processToken(ctx, methodId, token);
        // The order code in the address is not signed. Don't report the payment of one
        // order as the payment of another.
        outcome =
          result.orderCode === undefined || result.orderCode === orderCode
            ? result.outcome
            : 'failure';
      } catch (error) {
        // The customer may have paid. Send them back to the shop instead of showing an
        // error page, and let the notification from iyzico finish the order.
        outcome = 'pending';
        logFailure(error, `Could not process the callback for order ${orderCode}`);
      }
    }
    response.redirect(303, this.iyzicoService.getRedirectUrl(method, orderCode, outcome));
  }

  /** iyzico repeats a notification until it gets a 2xx response, so errors are not caught. */
  @Post('webhook/:channelToken/:methodId')
  @HttpCode(200)
  async webhook(
    @Param('channelToken') channelToken: string,
    @Param('methodId') methodId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const token = readToken(body);
    if (!token) {
      return;
    }
    const ctx = await this.createContext(channelToken);
    if (!(await this.iyzicoService.findMethod(ctx, methodId))) {
      throw new NotFoundException();
    }
    try {
      await this.iyzicoService.processToken(ctx, methodId, token);
    } catch (error) {
      logFailure(error, 'Could not process an iyzico notification');
      throw error;
    }
  }

  private async createContext(channelToken: string): Promise<RequestContext> {
    const channel = await this.channelService.getChannelFromToken(channelToken);
    return this.requestContextService.create({ apiType: 'admin', channelOrToken: channel });
  }
}

function readToken(body: unknown): string | undefined {
  const token = (body as { token?: unknown } | undefined)?.token;
  return typeof token === 'string' && /^[\w-]{1,100}$/.test(token) ? token : undefined;
}

function logFailure(error: unknown, message: string): void {
  const reason = error instanceof Error ? error.message : String(error);
  // The stack is only useful for errors that this plugin doesn't expect.
  const stack =
    error instanceof Error && !(error instanceof IyzicoUnknownResultError)
      ? error.stack
      : undefined;
  Logger.error(`${message}: ${reason}`, loggerCtx, stack);
}
