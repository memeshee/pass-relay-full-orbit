import { verifyStage } from '../src/evidence/check';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const stage = (args.find((arg) => !arg.startsWith('--')) ?? 'wave1') as 'spike' | 'wave1' | 'release';
  if (!['spike', 'wave1', 'release'].includes(stage)) throw new Error('Stage must be spike, wave1 or release.');
  const mode = args.includes('--offline') ? 'offline' : 'live';
  const report = await verifyStage(stage, mode);
  for (const error of report.errors) console.error(`FAIL: ${error}`);
  for (const note of report.notes) console.log(note);
  if (report.ok) console.log(`Verified ${report.stage} (${report.mode}): ${report.checkedCases} cases, no errors.`);
  if (!report.ok) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
