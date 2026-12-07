/**
 * Stable report filenames tied to the selected canonical source snapshots.
 * Contains opaque source IDs/version only: never a pupil, teacher, school name
 * or a free-text title. Invalid sources receive an explicit generic fallback.
 *
 * ReportCsv enforces its own length/character allowlist when downloading.
 */
export function scopedBasicReportName(
  kind: 'exam-marks' | 'class-routine',
  ids: readonly string[],
  version?: number,
): string {
  if (
    !ids.length ||
    ids.length > 2 ||
    ids.some((id) => !/^[a-z0-9][a-z0-9-]{0,35}$/u.test(id.toLowerCase())) ||
    (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
  )
    return kind + '-scope-unavailable';
  const label = [kind, ...ids.map((id) => id.toLowerCase())];
  if (version !== undefined) label.push('v' + version);
  const result = label.join('-');
  return result.length <= 100 ? result : kind + '-scope-unavailable';
}
