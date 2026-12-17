import { z } from 'zod';
import {
  coachingDimensionSchema,
  coachingGradeSchema,
  coachingGradesSchema,
} from '@shadow-mind/shared';
import type { CoachingGrade, CoachingResponse } from '@shadow-mind/shared';

const followupSchema = z.strictObject({ dimension: coachingDimensionSchema });
export const coachingOutputSchemas = {
  followup: z.toJSONSchema(followupSchema),
  grade: z.toJSONSchema(coachingGradeSchema),
  assessment: z.toJSONSchema(z.strictObject({ grades: z.array(coachingGradeSchema).length(3) })),
};
const assessmentSchema = z.strictObject({ grades: coachingGradesSchema });

export function parseFollowup(value: unknown) {
  return followupSchema.parse(value).dimension;
}

export function parseCoachJson(text: string): unknown {
  return JSON.parse(text.replace(/^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i, '$1')) as unknown;
}

function supported(grade: CoachingGrade, responses: readonly CoachingResponse[]): boolean {
  const evidence = grade.evidence;
  if (!evidence) return grade.score === 0;
  return responses.some(
    (response) => response.step === evidence.step && response.text.includes(evidence.excerpt),
  );
}

export function parseAssessment(value: unknown, responses: readonly CoachingResponse[]) {
  const { grades } = assessmentSchema.parse(value);
  if (!grades.every((grade) => supported(grade, responses)))
    throw new Error('Unsupported rubric evidence');
  return grades;
}

export function parseRetry(value: unknown, response: CoachingResponse) {
  const grade = coachingGradeSchema.parse(value);
  if (!supported(grade, [response])) throw new Error('Unsupported retry evidence');
  return grade;
}
