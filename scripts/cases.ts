import { matrixPlan } from '../src/run/matrix';

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes('--plan')) {
    const plan = matrixPlan();
    for (const cell of plan) {
      console.log(`${cell.id} [profile ${cell.profile}] ${cell.route} (${cell.requiredLayer}) — ${cell.title}`);
    }
    console.log(`Plan only: ${plan.length} cells. No signature, transaction or network write was made.`);
    return;
  }
  throw new Error('Live matrix execution is added after the independent evidence verifier (T12/T16). Use --plan now.');
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
