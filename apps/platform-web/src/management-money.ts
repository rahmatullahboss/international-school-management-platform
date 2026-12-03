export const money = (minor: string) => {
  if (!/^\d+$/.test(minor)) return '—';
  const n = BigInt(minor);
  return '৳' + (n / 100n).toLocaleString('bn-BD') + '.' + (n % 100n).toString().padStart(2, '0');
};
