import { useEffect, useState } from 'react';
import { formatAmount, parseAmount } from '../domain/amount';
import { defaultTermsFor, profileFor, PROFILES } from '../domain/match';
import type { OfferInput, MatchResult, SellerPreference } from '../domain/types';
import type { Phase } from '../domain/state';

interface QuoteProps {
  offer: OfferInput;
  quote: MatchResult;
  phase: Phase;
  onChange: (offer: OfferInput) => void;
  onIssue: () => void;
  busy?: boolean;
}

export function Quote({ offer, quote, phase, onChange, onIssue, busy }: QuoteProps) {
  const [profile, setProfile] = useState(offer.profile);
  const [buyerPresent, setBuyerPresent] = useState(offer.buyerPresent);
  const [buyerMax, setBuyerMax] = useState(formatAmount(offer.buyerMax ?? quote.quote.gaFace));
  const [sellerMin, setSellerMin] = useState(formatAmount(offer.sellerMin ?? quote.quote.net));
  const [extraMax, setExtraMax] = useState(formatAmount(offer.extraMax ?? quote.quote.extra));
  const [buyerBudget, setBuyerBudget] = useState(formatAmount(offer.buyerBudget ?? quote.quote.gaFace));
  const [upgraderBudget, setUpgraderBudget] = useState(formatAmount(offer.upgraderBudget ?? quote.quote.extra));
  const [preference, setPreference] = useState<SellerPreference>(offer.sellerPreference ?? 'cash');
  const [formError, setFormError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setProfile(offer.profile);
    setBuyerPresent(offer.buyerPresent);
    setBuyerMax(formatAmount(offer.buyerMax ?? quote.quote.gaFace));
    setSellerMin(formatAmount(offer.sellerMin ?? quote.quote.net));
    setExtraMax(formatAmount(offer.extraMax ?? quote.quote.extra));
    setBuyerBudget(formatAmount(offer.buyerBudget ?? quote.quote.gaFace));
    setUpgraderBudget(formatAmount(offer.upgraderBudget ?? quote.quote.extra));
    setPreference(offer.sellerPreference ?? 'cash');
  }, [offer.profile]);

  useEffect(() => {
    if (phase === 'draft' || phase === 'superseded') {
      setFormError(null);
      setProfile(offer.profile);
      setBuyerPresent(offer.buyerPresent);
      setBuyerMax(formatAmount(offer.buyerMax ?? quote.quote.gaFace));
      setSellerMin(formatAmount(offer.sellerMin ?? quote.quote.net));
      setExtraMax(formatAmount(offer.extraMax ?? quote.quote.extra));
      setBuyerBudget(formatAmount(offer.buyerBudget ?? quote.quote.gaFace));
      setUpgraderBudget(formatAmount(offer.upgraderBudget ?? quote.quote.extra));
      setPreference(offer.sellerPreference ?? 'cash');
    }
  }, [phase]);

  function apply(next: Partial<{ profile: number; buyerPresent: boolean; buyerMax: string; sellerMin: string; extraMax: string; buyerBudget: string; upgraderBudget: string; preference: SellerPreference }>) {
    const nextProfile = next.profile ?? profile;
    let defs: ReturnType<typeof defaultTermsFor> | null = null;
    if (next.profile !== undefined) {
      try { defs = defaultTermsFor(profileFor(nextProfile)); } catch { setFormError('Choose an available offer profile.'); return; }
    }
    const values = {
      profile: nextProfile,
      buyerPresent: next.buyerPresent ?? buyerPresent,
      buyerMax: next.buyerMax ?? (defs ? formatAmount(defs.buyerMax) : buyerMax),
      sellerMin: next.sellerMin ?? (defs ? formatAmount(defs.sellerMin) : sellerMin),
      extraMax: next.extraMax ?? (defs ? formatAmount(defs.extraMax) : extraMax),
      buyerBudget: next.buyerBudget ?? (defs ? formatAmount(defs.buyerBudget) : buyerBudget),
      upgraderBudget: next.upgraderBudget ?? (defs ? formatAmount(defs.upgraderBudget) : upgraderBudget),
      preference: next.preference ?? preference,
    };
    // Keep raw editable strings independent from validation. A failed parse
    // must not rewind the input and turn 60.2 into 602.
    setProfile(values.profile);
    setBuyerPresent(values.buyerPresent);
    setBuyerMax(values.buyerMax);
    setSellerMin(values.sellerMin);
    setExtraMax(values.extraMax);
    setBuyerBudget(values.buyerBudget);
    setUpgraderBudget(values.upgraderBudget);
    setPreference(values.preference);
    try {
      const offerNext: OfferInput = {
        profile: values.profile,
        buyerPresent: values.buyerPresent,
        buyerMax: parseAmount(values.buyerMax),
        sellerMin: parseAmount(values.sellerMin),
        extraMax: parseAmount(values.extraMax),
        buyerBudget: parseAmount(values.buyerBudget),
        upgraderBudget: parseAmount(values.upgraderBudget),
        sellerPreference: values.preference,
      };
      setFormError(null);
      onChange(offerNext);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Enter a valid amount.');
    }
  }

  const isDraft = phase === 'draft' || phase === 'superseded';
  const q = quote.quote;
  const canIssue = quote.ok && !formError && isDraft;

  return (
    <section className="quote-panel" aria-labelledby="quote-heading">
      <p className="eyebrow">Sold-out upgrade · fictional example</p>
      <h1 id="quote-heading">Move up to VIP</h1>
      <p className="lede">Both tiers are sold out. A buyer wants your GA and a VIP holder is leaving.</p>
      <div className="price-lines" aria-label="Upgrade calculation">
        <div><span>VIP offered</span><strong>{formatAmount(q.vipFace)}</strong></div>
        <div><span>Your GA sale{quote.quote.royalty > 0 ? ` − ${formatAmount(q.rg)} royalty` : ''}</span><strong>−{formatAmount(q.credit)}</strong></div>
        <div className="total"><span>You add</span><strong>{formatAmount(q.extra)}</strong><small>test XLM</small></div>
      </div>
      <p className="promise">Your GA changes hands only if VIP becomes yours.</p>
      <p className={`quote-message ${quote.ok ? 'is-ok' : 'is-blocked'}`} role="status">{quote.message}</p>
      {q.royalty > 0 && (
        <dl className="fee-detail">
          <div><dt>VIP seller receives</dt><dd>{formatAmount(q.net)}</dd></div>
          <div><dt>Organizer royalties</dt><dd>{formatAmount(q.organizerReceives)} ({formatAmount(q.rg)} GA + {formatAmount(q.rv)} VIP)</dd></div>
          <div><dt>Network fees</dt><dd>Paid separately by the temporary host fee account</dd></div>
        </dl>
      )}

      <button type="button" className="text-button" aria-expanded={open} aria-controls="offer-editor" onClick={() => setOpen(!open)}>
        {open ? 'Close offer settings' : 'Change the offers'}
      </button>
      {open && (
        <div id="offer-editor" className="offer-editor">
          <div className="field">
            <label htmlFor="profile">Offer profile</label>
            <select id="profile" value={profile} onChange={(event) => apply({ profile: Number(event.target.value) })} disabled={!isDraft}>
              {PROFILES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="buyer-present">Waiting GA buyer</label>
              <select id="buyer-present" value={buyerPresent ? 'yes' : 'no'} onChange={(event) => apply({ buyerPresent: event.target.value === 'yes' })} disabled={!isDraft}>
                <option value="yes">Yes, one buyer</option>
                <option value="no">No buyer</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="preference">VIP seller wants</label>
              <select id="preference" value={preference} onChange={(event) => apply({ preference: event.target.value as SellerPreference })} disabled={!isDraft}>
                <option value="cash">Cash only</option>
                <option value="reciprocal">GA in return</option>
              </select>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="extra-max">Maximum I’ll add <span className="unit">test XLM</span></label>
              <input id="extra-max" inputMode="decimal" value={extraMax} onChange={(event) => apply({ extraMax: event.target.value })} disabled={!isDraft} />
            </div>
            <div className="field">
              <label htmlFor="upgrader-budget">My test cash budget <span className="unit">test XLM</span></label>
              <input id="upgrader-budget" inputMode="decimal" value={upgraderBudget} onChange={(event) => apply({ upgraderBudget: event.target.value })} disabled={!isDraft} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="buyer-max">Buyer’s maximum <span className="unit">test XLM</span></label>
              <input id="buyer-max" inputMode="decimal" value={buyerMax} onChange={(event) => apply({ buyerMax: event.target.value })} disabled={!isDraft} />
            </div>
            <div className="field">
              <label htmlFor="buyer-budget">Buyer’s test budget <span className="unit">test XLM</span></label>
              <input id="buyer-budget" inputMode="decimal" value={buyerBudget} onChange={(event) => apply({ buyerBudget: event.target.value })} disabled={!isDraft} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="seller-min">VIP seller’s minimum net <span className="unit">test XLM</span></label>
            <input id="seller-min" inputMode="decimal" value={sellerMin} onChange={(event) => apply({ sellerMin: event.target.value })} disabled={!isDraft} />
          </div>
          {formError && <p className="error-text" role="alert">{formError}</p>}
          <p className="fine-print">Changing a cap never changes your test budget. Fees are charged on both sales; the organizer receives them, not Pass Relay.</p>
        </div>
      )}

      <div className="primary-action">
        <button type="button" className="primary-button" onClick={onIssue} disabled={!canIssue || busy}>
          {phase === 'issuing' ? 'Setting up test accounts…' : 'Set up this exchange'}
        </button>
        <p className="fine-print">You control all three demo accounts in this tab. Nothing has been sold. Testnet only; no real money or venue admission.</p>
      </div>
    </section>
  );
}
