import type { MatchResult } from './types';

export type Role = 'buyer' | 'upgrader' | 'seller';
export type RoleStatus = 'waiting' | 'approved' | 'declined';

export type Phase =
  | 'draft'
  | 'issuing'
  | 'ready'
  | 'preparing'
  | 'collecting'
  | 'authorized'
  | 'sending'
  | 'confirming'
  | 'withdrawing'
  | 'settled'
  | 'failed'
  | 'unknown'
  | 'withdrawn'
  | 'declined'
  | 'expired'
  | 'superseded';

export interface CaseStateView {
  tickets: {
    ga: Record<string, unknown>;
    vip: Record<string, unknown>;
  };
  validity: { ga: boolean; vip: boolean };
  withdrawn: boolean;
  receipt: unknown;
  balances: Record<string, { sac: string; native: { address: string; balanceStroops: string; spendableStroops: string; reserveStroops: string; sequence: string } }>;
  readLedgers: Record<string, number>;
}

export interface SessionSnapshot {
  phase: Phase;
  quote: MatchResult;
  roles: Record<Role, RoleStatus>;
  event?: string;
  endLedger?: number;
  latestLedger?: number;
  hash?: string;
  ledger?: number;
  feeCharged?: string;
  error?: string;
  receipt?: unknown;
  current?: CaseStateView;
  staleHistory?: boolean;
  readError?: string;
}

export function initialSnapshot(quote: MatchResult): SessionSnapshot {
  return {
    phase: 'draft',
    quote,
    roles: { buyer: 'waiting', seller: 'waiting', upgrader: 'waiting' },
  };
}

export type SessionAction =
  | { type: 'offer-changed'; quote: MatchResult }
  | { type: 'issuing' }
  | { type: 'issued'; event: string; endLedger: number; latestLedger?: number }
  | { type: 'preparing' }
  | { type: 'prepared' }
  | { type: 'approved'; role: Role }
  | { type: 'declined'; role: Role }
  | { type: 'sending'; hash: string }
  | { type: 'withdrawing'; hash: string }
  | { type: 'confirming' }
  | { type: 'confirmed'; ledger?: number; feeCharged?: string; current?: CaseStateView }
  | { type: 'current-read'; current?: CaseStateView; error?: string }
  | { type: 'retry-ready' }
  | { type: 'failed'; error: string; hash?: string; current?: CaseStateView }
  | { type: 'unknown'; error: string; hash?: string }
  | { type: 'withdrawn'; current?: CaseStateView; hash?: string; ledger?: number }
  | { type: 'expired'; error?: string }
  | { type: 'superseded'; quote: MatchResult };

const cleared: Pick<SessionSnapshot, 'event' | 'endLedger' | 'hash' | 'ledger' | 'feeCharged' | 'error' | 'receipt' | 'current' | 'staleHistory' | 'readError'> = {};

export function reduce(state: SessionSnapshot, action: SessionAction): SessionSnapshot {
  switch (action.type) {
    case 'offer-changed':
    case 'superseded':
      return { ...initialSnapshot(action.quote), phase: action.type === 'superseded' ? 'superseded' : 'draft' };
    case 'issuing':
      if (state.phase !== 'draft' && state.phase !== 'superseded') return state;
      return { ...state, phase: 'issuing', ...cleared };
    case 'issued':
      if (state.phase !== 'issuing') return state;
      return { ...state, phase: 'ready', event: action.event, endLedger: action.endLedger, latestLedger: action.latestLedger, roles: { buyer: 'waiting', seller: 'waiting', upgrader: 'waiting' } };
    case 'preparing':
      if (state.phase !== 'ready') return state;
      return { ...state, phase: 'preparing', ...cleared };
    case 'prepared':
      if (state.phase !== 'preparing') return state;
      return { ...state, phase: 'collecting', roles: { buyer: 'waiting', seller: 'waiting', upgrader: 'waiting' } };
    case 'approved': {
      if (state.phase !== 'collecting' && state.phase !== 'authorized') return state;
      if (state.roles[action.role] === 'declined') return state;
      const roles = { ...state.roles, [action.role]: 'approved' as const };
      const all = roles.buyer === 'approved' && roles.seller === 'approved' && roles.upgrader === 'approved';
      return { ...state, roles, phase: all ? 'authorized' : 'collecting' };
    }
    case 'declined': {
      if (state.phase !== 'collecting' && state.phase !== 'authorized') return state;
      return { ...state, phase: 'declined', roles: { ...state.roles, [action.role]: 'declined' }, error: `${action.role} declined. No exchange was sent.` };
    }
    case 'sending':
      if (state.phase !== 'authorized') return state;
      return { ...state, phase: 'sending', hash: action.hash, error: undefined };
    case 'withdrawing':
      if (!['ready', 'collecting', 'authorized', 'sending', 'confirming', 'unknown'].includes(state.phase)) return state;
      return { ...state, phase: 'withdrawing', hash: action.hash, error: undefined };
    case 'confirming':
      if (state.phase !== 'sending' && state.phase !== 'withdrawing') return state;
      return { ...state, phase: 'confirming' };
    case 'confirmed':
      if (!['confirming', 'sending', 'unknown'].includes(state.phase)) return state;
      return { ...state, phase: 'settled', ledger: action.ledger, feeCharged: action.feeCharged, current: action.current, error: undefined, readError: undefined };
    case 'current-read':
      return { ...state, current: action.current ?? state.current, readError: action.error };
    case 'retry-ready':
      if (state.phase !== 'failed' || state.hash) return state;
      return { ...state, phase: 'authorized', error: undefined, readError: undefined };
    case 'failed':
      if (!['sending', 'confirming', 'withdrawing', 'unknown', 'ready', 'preparing', 'issuing', 'collecting', 'authorized'].includes(state.phase)) return state;
      return { ...state, phase: 'failed', error: action.error, hash: action.hash ?? state.hash, current: action.current };
    case 'unknown':
      return { ...state, phase: 'unknown', error: action.error, hash: action.hash ?? state.hash };
    case 'withdrawn':
      return { ...state, phase: 'withdrawn', hash: action.hash ?? state.hash, ledger: action.ledger ?? state.ledger, current: action.current, error: undefined };
    case 'expired':
      return { ...state, phase: 'expired', error: action.error ?? 'This offer expired. Request fresh signatures for a new ledger window.' };
    default:
      return state;
  }
}
