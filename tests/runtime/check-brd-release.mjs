import assert from 'node:assert/strict';
import console from 'node:console';
import { readFile } from 'node:fs/promises';
import process from 'node:process';

const filename = process.argv[2];
assert(filename, 'Usage: node tests/runtime/check-brd-release.mjs evidence.json');
const evidence = JSON.parse(await readFile(filename, 'utf8'));
const platforms = ['meet', 'zoom', 'teams'];
const checks = [
  'phonePairing',
  'tabletPairing',
  'keyboardAndScreenReader',
  'sustainedLoad',
  'retentionConfirmed',
];
const rehearsalChecks = [
  'captions',
  'sttFallback',
  'reconnectPaused',
  'orderedUniqueAnswers',
  'sessionCleanup',
];
assert(Array.isArray(evidence.cases), 'Include one record per test case.');
assert(
  evidence.cases.every(
    (row) =>
      platforms.includes(row.platform) &&
      typeof row.expectedQuestion === 'boolean' &&
      ['correct', 'incorrect', 'none'].includes(row.detection) &&
      (row.expectedQuestion || row.detection !== 'correct') &&
      typeof row.correct === 'boolean' &&
      typeof row.relevant === 'boolean' &&
      typeof row.speakable === 'boolean' &&
      (row.firstUsefulMs === null ||
        (Number.isFinite(row.firstUsefulMs) && row.firstUsefulMs >= 0)),
  ),
  'Each case must use the documented platform, detection, rubric, and timing fields.',
);

function summarize(cases) {
  const positives = cases.filter((row) => row.expectedQuestion);
  const detected = cases.filter((row) => row.detection !== 'none');
  const correct = detected.filter((row) => row.detection === 'correct');
  const acceptable = correct.filter((row) => row.correct && row.relevant && row.speakable);
  const timings = acceptable
    .map((row) => row.firstUsefulMs)
    .filter((ms) => ms !== null)
    .sort((left, right) => left - right);
  const fraction = (count, total) => (total === 0 ? 0 : count / total);
  return {
    positives: positives.length,
    negatives: cases.length - positives.length,
    precision: fraction(correct.length, detected.length),
    recall: fraction(correct.length, positives.length),
    quality: fraction(acceptable.length, correct.length),
    p95Ms: timings[Math.ceil(timings.length * 0.95) - 1] ?? null,
    missingTimings: acceptable.length - timings.length,
  };
}

const overall = summarize(evidence.cases);
const byPlatform = Object.fromEntries(
  platforms.map((platform) => [
    platform,
    summarize(evidence.cases.filter((row) => row.platform === platform)),
  ]),
);
console.log(JSON.stringify({ ...overall, byPlatform }));

const failures = [];
for (const [label, score] of Object.entries({ overall, ...byPlatform })) {
  if (score.precision < 0.9 || score.recall < 0.9 || score.quality < 0.9)
    failures.push(`${label}: meet the 90% precision, recall, and answer quality thresholds.`);
  if (score.missingTimings || score.p95Ms === null || score.p95Ms > 8000)
    failures.push(
      `${label}: record all useful-answer timings and meet the eight-second p95 target.`,
    );
}
for (const platform of platforms) {
  if (byPlatform[platform].positives < 10 || byPlatform[platform].negatives < 10)
    failures.push(`Evaluate at least 10 positive and 10 negative cases for ${platform}.`);
  const run = evidence.rehearsals?.[platform];
  if (
    !Number.isFinite(run?.minutes) ||
    run.minutes < 30 ||
    rehearsalChecks.some((key) => run[key] !== true)
  )
    failures.push(`Complete the 30-minute hosted ${platform} rehearsal.`);
}
for (const check of checks) {
  if (evidence[check] !== true) failures.push(`Complete ${check}.`);
}
if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
}
