export const endpoint = '/auth/v1/finance/expenses';
export type Totals = {
  cashInMinor: string;
  cashOutMinor: string;
  feeCollectionsMinor: string;
  refundsMinor: string;
  cashExpensesMinor: string;
  incomeMinor: string;
  expenseMinor: string;
};
export const money = (v: string | bigint) => {
  const n = BigInt(v);
  const a = n < 0n ? -n : n;
  return (
    (n < 0n ? '-' : '') + '৳' + (a / 100n).toString() + '.' + (a % 100n).toString().padStart(2, '0')
  );
};
