import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { BasicStudentCards, StudentIdCard, cardPhotoUrl } from './basic-student-cards';
const card = {
  studentId: '00000000-0000-4000-8000-000000000001',
  name: 'পরীক্ষামূলক শিক্ষার্থী',
  studentNumber: 'QA-001',
  roll: 1,
  section: 'ষষ্ঠ — ক',
  year: '২০২৬',
  photoId: '00000000-0000-4000-8000-000000000002',
  photoReady: true,
};
const section = '00000000-0000-4000-8000-000000000003';
describe('Student ID card print template', () => {
  it('reuses current canonical fields and scoped image route', () => {
    const html = renderToStaticMarkup(
      <StudentIdCard
        school="পরীক্ষামূলক স্কুল"
        campus="মূল ক্যাম্পাস"
        card={card}
        sectionId={section}
        onReady={() => {}}
        onError={() => {}}
      />,
    );
    expect(html).toContain('QA-001');
    expect(html).toContain('ষষ্ঠ — ক');
    expect(html).toContain('/auth/v1/office/student-cards?');
    expect(html).not.toContain('phone');
    expect(
      new URL(cardPhotoUrl(section, card), 'https://test.example').searchParams.get('photoId'),
    ).toBe(card.photoId);
  });
  it('marks missing photo explicitly and does not load a public placeholder', () => {
    const html = renderToStaticMarkup(
      <StudentIdCard
        school="স্কুল"
        campus="ক্যাম্পাস"
        card={{ ...card, photoId: null, photoReady: false }}
        sectionId={section}
        onReady={() => {}}
        onError={() => {}}
      />,
    );
    expect(html).toContain('ছবি নেই');
    expect(html).not.toContain('<img');
    expect(renderToStaticMarkup(<BasicStudentCards sections={[]} />)).toContain(
      'শিক্ষার্থীর আইডি কার্ড ও ছবি',
    );
  });
});
