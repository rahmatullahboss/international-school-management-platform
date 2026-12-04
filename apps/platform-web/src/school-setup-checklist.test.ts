import { describe, it, expect } from 'vitest';
import { setupSteps } from './school-setup-checklist';
const fixture = {
  ok: true as const,
  canSetup: true,
  years: [],
  terms: [],
  curricula: [],
  courses: [],
  sections: [],
  staff: [],
  assignments: [],
  dailyPolicyId: null,
  financeReady: false,
};
describe('school onboarding checklist', () => {
  it('never marks an unconfigured new school ready', () =>
    expect(setupSteps(fixture).every((s) => !s.ready)).toBe(true));
  it('derives readiness only from canonical data', () => {
    const steps = setupSteps({
      ...fixture,
      years: [{}],
      terms: [{}],
      financeReady: true,
      staff: [{ loginLinked: true }],
    });
    expect(steps.map((s) => s.ready)).toEqual([true, false, true, true, false]);
  });
});
