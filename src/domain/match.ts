import { formatAmount, UNIT } from './amount';
import type { BlockerCode, ComputedQuote, MatchResult, OfferInput, ProfileDefinition } from './types';

export const PROFILES: readonly ProfileDefinition[] = Object.freeze([
  { id: 0, label: 'No royalty', gaFace: 40n * UNIT, vipFace: 100n * UNIT, royalty: 0, capBps: 10_000, entryDelaySeconds: 0 },
  { id: 1, label: '5% seller royalty', gaFace: 40n * UNIT, vipFace: 100n * UNIT, royalty: 500, capBps: 10_000, entryDelaySeconds: 0 },
  { id: 2, label: 'Independent price example', gaFace: 500n * UNIT, vipFace: 1_475n * UNIT, royalty: 0, capBps: 10_000, entryDelaySeconds: 0 },
  { id: 3, label: 'Resale disabled', gaFace: 40n * UNIT, vipFace: 100n * UNIT, royalty: 0, capBps: 0, entryDelaySeconds: 0 },
  { id: 4, label: 'Not yet eligible', gaFace: 40n * UNIT, vipFace: 100n * UNIT, royalty: 0, capBps: 10_000, entryDelaySeconds: 3_600 },
]);

const BPS = 10_000n;

export function profileFor(id: number): ProfileDefinition {
  const profile = PROFILES.find((item) => item.id === id);
  if (!profile) throw new Error('Unknown offer profile.');
  return profile;
}

export function defaultTermsFor(profile: ProfileDefinition): { buyerMax: bigint; sellerMin: bigint; extraMax: bigint; buyerBudget: bigint; upgraderBudget: bigint } {
  const base = quoteBase(profile, profile.gaFace, profile.vipFace, profile.royalty, profile.capBps);
  return {
    buyerMax: profile.gaFace,
    sellerMin: base.net,
    extraMax: base.extra,
    buyerBudget: profile.gaFace,
    upgraderBudget: base.extra,
  };
}

function quoteBase(profile: ProfileDefinition, g: bigint, v: bigint, royalty: number, capBps: number): ComputedQuote {
  const rg = (g * BigInt(royalty)) / BPS;
  const rv = (v * BigInt(royalty)) / BPS;
  const credit = g - rg;
  const net = v - rv;
  const extra = v - credit;
  return {
    profile: profile.id,
    gaFace: g,
    vipFace: v,
    royalty,
    capBps,
    rg,
    rv,
    credit,
    net,
    extra,
    buyerPays: g,
    upgraderPays: extra,
    sellerReceives: net,
    organizerReceives: rg + rv,
  };
}

/** Closed one-edition matcher. It never finds liquidity, adjusts a limit or signs. */
export function evaluateOffer(input: OfferInput): MatchResult {
  const blockers: BlockerCode[] = [];
  let profile: ProfileDefinition;
  try {
    profile = profileFor(input.profile);
  } catch {
    const fallback = PROFILES[0]!;
    return {
      ok: false,
      blockers: ['InvalidProfile'],
      quote: quoteBase(fallback, fallback.gaFace, fallback.vipFace, fallback.royalty, fallback.capBps),
      requiredExtra: fallback.vipFace - fallback.gaFace,
      requiredBudget: fallback.vipFace - fallback.gaFace,
      message: 'Choose one of the available fictional offer profiles.',
    };
  }
  const g = profile.gaFace;
  const v = profile.vipFace;
  const quote = quoteBase(profile, g, v, profile.royalty, profile.capBps);
  if (g <= 0n || v <= g) blockers.push('InvalidAmount');
  if (profile.capBps === 0) blockers.push('ResaleClosed');
  if (profile.capBps > 10_000 || g * BPS > g * BigInt(profile.capBps) || v * BPS > v * BigInt(profile.capBps)) blockers.push('PriceCapExceeded');
  if (profile.entryDelaySeconds > 0) blockers.push('OutsideWindow');
  if (!input.buyerPresent) blockers.push('NoBuyer');
  if ((input.sellerPreference ?? 'cash') === 'reciprocal') blockers.push('ReciprocalOnly');
  const buyerMax = input.buyerMax ?? g;
  const sellerMin = input.sellerMin ?? quote.net;
  const extraMax = input.extraMax ?? quote.extra;
  const buyerBudget = input.buyerBudget ?? g;
  const upgraderBudget = input.upgraderBudget ?? quote.extra;
  if (buyerMax < g) blockers.push('BuyerCap');
  if (sellerMin > quote.net) blockers.push('SellerMinimum');
  if (extraMax < quote.extra) blockers.push('ExtraCap');
  if (buyerBudget < g) blockers.push('InsufficientBuyer');
  if (upgraderBudget < quote.extra) blockers.push('InsufficientUpgrader');
  if (quote.credit <= 0n || quote.net < quote.credit || quote.extra < 0n) blockers.push('InvalidAmount');

  const ok = blockers.length === 0;
  let message = `You add ${formatAmount(quote.extra)} test XLM. Your GA sale covers ${formatAmount(quote.credit)} of the ${formatAmount(v)} VIP price.`;
  if (blockers.includes('ResaleClosed')) message = 'Resale is disabled for this example. You keep GA-01.';
  else if (blockers.includes('OutsideWindow')) message = 'Admission is not yet open for this profile. No passes should be created until the window opens.';
  else if (blockers.includes('NoBuyer')) message = 'No buyer for GA. You can keep it or change the example.';
  else if (blockers.includes('ReciprocalOnly')) message = 'This VIP holder wants GA in return, not cash. A direct swap is a different job.';
  else if (blockers.includes('ExtraCap')) message = `The most you’ll add is ${formatAmount(extraMax)}. The two fees leave ${formatAmount(quote.credit)} from GA, so you need ${formatAmount(quote.extra)}.`;
  else if (blockers.includes('InsufficientUpgrader')) message = `Your test budget is ${formatAmount(upgraderBudget)}. This exchange needs ${formatAmount(quote.extra)}.`;
  else if (blockers.includes('BuyerCap')) message = `The buyer’s maximum is ${formatAmount(buyerMax)}, below the ${formatAmount(g)} GA price.`;
  else if (blockers.includes('InsufficientBuyer')) message = `The buyer has ${formatAmount(buyerBudget)}. GA costs ${formatAmount(g)}.`;
  else if (blockers.includes('SellerMinimum')) message = `The VIP seller requires ${formatAmount(sellerMin)} net, but this sale nets ${formatAmount(quote.net)}.`;
  else if (blockers.includes('InvalidAmount')) message = 'These offer terms are not valid for a linked exchange.';

  return {
    ok,
    blockers,
    quote,
    requiredExtra: quote.extra,
    requiredBudget: quote.extra,
    minimumExtraCap: blockers.includes('ExtraCap') ? quote.extra : undefined,
    minimumUpgraderBudget: blockers.includes('InsufficientUpgrader') ? quote.extra : undefined,
    minimumBuyerBudget: blockers.includes('InsufficientBuyer') ? g : undefined,
    minimumSellerMin: blockers.includes('SellerMinimum') ? quote.net : undefined,
    message,
  };
}
