import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { AdmitCard, BasicExams, ExamRoutine, QuestionPaper } from './basic-exams';
const id = '96000000-0000-4000-8000-000000000015';
const subject = {
  id,
  courseId: id,
  name: 'বাংলা',
  teacherId: id,
  teacher: 'শিক্ষক',
  date: '2026-12-02',
  startsAt: '09:00:00',
  endsAt: '10:00:00',
  maxMarks: 100,
  canWrite: true,
  questionVersion: 2,
  questionFinal: true,
};
const candidate = {
  studentId: id,
  studentNumber: 'QA-001',
  name: 'পরীক্ষামূলক শিক্ষার্থী',
  roll: 1,
};
const detail = {
  ok: true as const,
  school: 'পরীক্ষামূলক স্কুল',
  campus: 'মূল ক্যাম্পাস',
  examId: id,
  title: 'বার্ষিক পরীক্ষা',
  section: 'ষষ্ঠ — ক',
  state: 'published' as const,
  version: 3,
  subjects: [subject],
  courses: [],
  teachers: [],
  roster: [],
  candidates: [candidate],
};
const paper = {
  ok: true as const,
  subjectId: id,
  version: 2,
  body: '১। বাংলা ভাষার গুরুত্ব লিখ।\n২। একটি অনুচ্ছেদ লিখ।',
  final: true,
  own: false,
};
describe('Bangla exam print templates', () => {
  it('prints approved student snapshot and canonical routine', () => {
    const html = renderToStaticMarkup(<AdmitCard detail={detail} candidate={candidate} />);
    expect(html).toContain('প্রবেশপত্র');
    expect(html).toContain('QA-001');
    expect(html).toContain('বাংলা');
    expect(html).toContain('09:00–10:00');
    expect(renderToStaticMarkup(<ExamRoutine subjects={[subject]} />)).toContain('পূর্ণমান');
  });
  it('renders only a matching published final question and preserves text lines', () => {
    const html = renderToStaticMarkup(
      <QuestionPaper detail={detail} subject={subject} paper={paper} />,
    );
    expect(html).toContain(paper.body);
    expect(html).toContain('অনুমোদিত সংস্করণ 2');
    expect(
      renderToStaticMarkup(
        <QuestionPaper detail={detail} subject={subject} paper={{ ...paper, final: false }} />,
      ),
    ).toBe('');
    expect(
      renderToStaticMarkup(
        <QuestionPaper detail={{ ...detail, state: 'draft' }} subject={subject} paper={paper} />,
      ),
    ).toBe('');
    expect(
      renderToStaticMarkup(
        <QuestionPaper
          detail={detail}
          subject={subject}
          paper={{ ...paper, subjectId: 'other' }}
        />,
      ),
    ).toBe('');
    expect(renderToStaticMarkup(<BasicExams />)).toContain('পরীক্ষা, প্রবেশপত্র ও প্রশ্নপত্র');
  });
});
