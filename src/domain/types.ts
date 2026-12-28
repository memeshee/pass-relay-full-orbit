export type BlockerCode =
  | 'InvalidAmount'
  | 'InvalidProfile'
  | 'ResaleClosed'
  | 'PriceCapExceeded'
  | 'NoBuyer'
  | 'BuyerCap'
  | 'SellerMinimum'
  | 'ExtraCap'
  | 'InsufficientBuyer'
  | 'InsufficientUpgrader'
  | 'ReciprocalOnly'
  | 'OutsideWindow';

export type SellerPreference = 'cash' | 'reciprocal';

export interface ProfileDefinition {
  id: number;
  label: string;
  gaFace: bigint;
  vipFace: bigint;
  royalty: number;
  capBps: number;
  entryDelaySeconds: number;
}

export interface OfferInput {
  profile: number;
  buyerPresent: boolean;
  buyerMax?: bigint;
  sellerMin?: bigint;
  extraMax?: bigint;
  buyerBudget?: bigint;
  upgraderBudget?: bigint;
  sellerPreference?: SellerPreference;
}

export interface ComputedQuote {
  profile: number;
  gaFace: bigint;
  vipFace: bigint;
  royalty: number;
  capBps: number;
  rg: bigint;
  rv: bigint;
  credit: bigint;
  net: bigint;
  extra: bigint;
  buyerPays: bigint;
  upgraderPays: bigint;
  sellerReceives: bigint;
  organizerReceives: bigint;
}

export interface MatchResult {
  ok: boolean;
  blockers: BlockerCode[];
  quote: ComputedQuote;
  requiredExtra: bigint;
  requiredBudget: bigint;
  minimumExtraCap?: bigint;
  minimumUpgraderBudget?: bigint;
  minimumBuyerBudget?: bigint;
  minimumSellerMin?: bigint;
  message: string;
}

export interface DealTerms {
  event: string;
  ga: string;
  vip: string;
  buyer: string;
  upgrader: string;
  seller: string;
  organizer: string;
  g: string;
  v: string;
  bidMax: string;
  extraMax: string;
  sellerMin: string;
  royalty: number;
  capBps: number;
  end: number;
}
