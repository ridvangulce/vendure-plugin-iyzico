import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';

import { IyzicoService } from './iyzico.service';
import type { CreatePaymentResult } from './iyzico.service';

@Resolver()
export class IyzicoResolver {
  constructor(private readonly iyzicoService: IyzicoService) {}

  @Mutation()
  @Allow(Permission.Owner)
  createIyzicoPayment(
    @Ctx() ctx: RequestContext,
    @Args() args: { input?: { paymentMethodCode?: string } },
  ): Promise<CreatePaymentResult> {
    return this.iyzicoService.createPayment(ctx, args.input?.paymentMethodCode);
  }
}
