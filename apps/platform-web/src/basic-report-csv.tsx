import { SecureCsvCodec } from '@school/integrations';
import { useState, type ReactElement } from 'react';
type Cell = string | number | boolean | null;
export function encodeBasicReport(rows: readonly (readonly Cell[])[]): string {
  const safe = rows.map((row) =>
    row.map((value) => {
      if (typeof value !== 'string') return value;
      const s = value.replace(/\r\n?/gu, '\n').replaceAll('\u0000', '');
      // Protect even whitespace/control-prefixed spreadsheet formulas.
      return /^[\s\p{Cf}]*[=+\-@]/u.test(s) || /^[\t\n]/u.test(s) ? "'" + s : s;
    }),
  );
  const csv = new SecureCsvCodec({ maxRows: 20001, maxColumns: 80 }).stringify(safe);
  if (new TextEncoder().encode(csv).length > 5 * 1024 * 1024)
    throw Error('CSV report exceeds limit');
  return '\uFEFF' + csv;
}
export function ReportCsv({
  name,
  rows,
}: {
  name: string;
  rows: readonly (readonly Cell[])[];
}): ReactElement {
  const [error, setError] = useState('');
  const visibleRows = Math.max(0, rows.length - 1);
  return (
    <span className="basic-report-export">
      <button
        type="button"
        disabled={rows.length < 2}
        onClick={() => {
          try {
            if (!/^[a-z0-9-]{1,100}$/u.test(name)) throw Error();
            const url = URL.createObjectURL(
              new Blob([encodeBasicReport(rows)], { type: 'text/csv;charset=utf-8' }),
            );
            const a = document.createElement('a');
            a.href = url;
            a.download = name + '.csv';
            document.body.append(a);
            try {
              a.click();
            } finally {
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
            setError('');
          } catch {
            setError('CSV তৈরি হয়নি।');
          }
        }}
      >
        প্রদর্শিত রিপোর্ট CSV
      </button>
      <small className="basic-report-export__scope">
        {visibleRows
          ? 'শুধু এই তালিকার ' + visibleRows.toLocaleString('bn-BD') + 'টি সারি'
          : 'CSV রপ্তানির মতো তথ্য নেই'}
      </small>
      {error ? <span role="alert">{error}</span> : null}
    </span>
  );
}
