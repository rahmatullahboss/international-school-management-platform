/**
 * Display-only conversion for authoritative integer minor-unit strings.
 * Never use this presentation helper to calculate or submit money.
 */
const bengaliDigits = '০১২৩৪৫৬৭৮৯';

export function formatOperatorMinorAmount(currency: string, minor: string): string {
  const raw = `${currency} ${minor} minor units`;
  // Keep unverified currency/amount visible as raw minor units rather than guessing.
  if (!/^[A-Z]{3}$/u.test(currency) || !/^-?\d{1,40}$/u.test(minor)) return raw;

  let decimals: number | undefined;
  try {
    decimals = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits;
  } catch {
    return raw;
  }
  if (decimals === undefined || decimals < 0 || decimals > 3) return raw;

  const value = BigInt(minor);
  const absolute = value < 0n ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const whole = (absolute / scale).toLocaleString('bn-BD');
  const fraction =
    decimals === 0
      ? ''
      : `.${(absolute % scale)
          .toString()
          .padStart(decimals, '0')
          .replace(/\d/gu, (digit) => bengaliDigits[Number(digit)] ?? digit)}`;
  const sign = value < 0n ? '−' : '';
  const unit = currency === 'BDT' ? '৳' : `${currency} `;
  return `${sign}${unit}${whole}${fraction}`;
}
