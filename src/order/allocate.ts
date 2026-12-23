/**
 * Splits `total` over the weights in whole units, so that the parts always add up to
 * exactly `total`. When the weights already add up to `total`, they are returned unchanged.
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (sum <= 0n) {
    throw new Error('Cannot split an amount without positive weights');
  }
  const parts = weights.map((weight, index) => {
    const product = BigInt(weight) * BigInt(total);
    return { index, amount: Number(product / sum), remainder: product % sum };
  });
  let rest = total - parts.reduce((a, part) => a + part.amount, 0);
  // The units lost by rounding down go to the parts that lost the most.
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of byRemainder) {
    if (rest === 0) break;
    part.amount += 1;
    rest -= 1;
  }
  return parts.map((part) => part.amount);
}
