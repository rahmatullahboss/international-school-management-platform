import type { ReactElement } from 'react';
import { SchoolPrintHeader, type PrintBrand } from './basic-school-branding';

export type PublishedResult = {
  ok: true;
  snapshotPublished: true;
  examId: string;
  studentId: string;
  exam: string;
  section: string;
  student: string;
  roll: number;
  studentNumber: string;
  publishedAt: string;
  evidenceHash: string;
  revised?: boolean;
  revision?: number;
  revisionHash?: string;
  revisedAt?: string;
  gpa: { status: string; gpa?: number | null };
  subjects: Array<{
    subjectId: string;
    subject: string;
    percent: number;
    label: string;
    gradePoint: number | null;
    passing: boolean;
    components: Array<{
      code: string;
      label: string;
      score: number | null;
      maxMarks: number;
      state: string;
    }>;
  }>;
};

export function ComponentReportCard({
  result,
  brand,
}: {
  result: PublishedResult;
  brand?: PrintBrand | undefined;
}): ReactElement | null {
  if (result.snapshotPublished !== true || !result.subjects.length) return null;
  const date = new Date(result.publishedAt);
  const releaseDate = Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' }).format(date)
    : '—';
  return (
    <section
      className={brand ? 'basic-marksheet component-report-card' : 'component-report-card'}
      data-ready={brand ? 'yes' : 'no'}
    >
      {brand ? (
        <SchoolPrintHeader school={brand.school} campus={brand.campus} brand={brand} />
      ) : null}
      <h3>
        {result.revised
          ? 'সংশোধিত প্রকাশিত ফলাফল — রিপোর্ট কার্ড'
          : 'প্রকাশিত ফলাফল — রিপোর্ট কার্ড'}
      </h3>
      {result.revised ? <p>সংশোধনের সংস্করণ: {result.revision ?? '—'}</p> : null}
      <h4>
        {result.exam} · {result.section}
      </h4>
      <dl className="component-report-identity">
        <div>
          <dt>শিক্ষার্থী</dt>
          <dd>{result.student}</dd>
        </div>
        <div>
          <dt>রোল</dt>
          <dd>{result.roll}</dd>
        </div>
        <div>
          <dt>শিক্ষার্থী আইডি</dt>
          <dd>{result.studentNumber}</dd>
        </div>
        <div>
          <dt>প্রকাশের তারিখ</dt>
          <dd>{releaseDate}</dd>
        </div>
      </dl>
      <table>
        <thead>
          <tr>
            <th>বিষয় ও অংশের নম্বর</th>
            <th>শতাংশ</th>
            <th>গ্রেড</th>
            <th>পয়েন্ট</th>
            <th>অবস্থা</th>
          </tr>
        </thead>
        <tbody>
          {result.subjects.map((s) => (
            <tr key={s.subjectId}>
              <td>
                <strong>{s.subject}</strong>
                {s.components.map((c) => (
                  <span className="component-report-score" key={c.code}>
                    {c.label}: {c.state === 'missing' ? 'অনুপস্থিত' : (c.score ?? '—')} /{' '}
                    {c.maxMarks}
                  </span>
                ))}
              </td>
              <td>{s.percent}%</td>
              <td>{s.label}</td>
              <td>{s.gradePoint ?? '—'}</td>
              <td>{s.passing ? 'উত্তীর্ণ' : 'অনুত্তীর্ণ'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="component-report-summary">
        {result.gpa.status === 'calculated' && typeof result.gpa.gpa === 'number'
          ? 'GPA: ' + result.gpa.gpa.toFixed(2)
          : result.gpa.status === 'failed'
            ? 'সামগ্রিক ফল: অনুত্তীর্ণ'
            : 'GPA প্রযোজ্য নয়'}
      </p>
      <p className="component-report-evidence">মূল প্রকাশনা রেফারেন্স: {result.evidenceHash}</p>
      {result.revised ? (
        <p className="component-report-evidence">সংশোধিত ফল রেফারেন্স: {result.revisionHash}</p>
      ) : null}
      <div className="component-report-signatures">
        <span>শ্রেণি শিক্ষকের স্বাক্ষর</span>
        <span>প্রতিষ্ঠান প্রধানের স্বাক্ষর</span>
      </div>
      {brand ? (
        <button type="button" onClick={() => window.print()}>
          রিপোর্ট কার্ড প্রিন্ট
        </button>
      ) : (
        <p>প্রিন্টের জন্য প্রতিষ্ঠানের ব্র্যান্ডিং লোড হতে হবে।</p>
      )}
    </section>
  );
}
