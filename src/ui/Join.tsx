import { useState } from 'react';
import { Keypair, rpc } from '@stellar/stellar-sdk';
import { formatAmount } from '../domain/amount';
import type { NetworkManifest } from '../stellar/read';
import type { Specs } from '../run/exchange';
import { MAX_HANDOFF_BYTES, approveGuestRequest, completeHostSettlement, createExternalCase, parseRequest, prepareHostSettlement, withdrawGuestOffer, HandoffError, type HandoffApproval, type HandoffRequest, type HostCase, type PreparedHost, type HandoffRole } from '../stellar/handoff';
import { PROFILES } from '../domain/match';

export interface LoadedForHandoff {
  manifest: NetworkManifest;
  specs: Specs;
  server: rpc.Server;
  baseReserve: number;
}

function downloadJson(name: string, value: unknown): void {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readTextFile(file: File | undefined): Promise<string> {
  if (!file) return Promise.reject(new HandoffError('Choose a JSON file first.'));
  if (file.size > MAX_HANDOFF_BYTES) return Promise.reject(new HandoffError('The file is larger than 24 KiB.'));
  return file.text();
}

export function Join({ role, loaded }: { role: HandoffRole; loaded: LoadedForHandoff }) {
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [requestText, setRequestText] = useState<string | null>(null);
  const [request, setRequest] = useState<HandoffRequest | null>(null);
  const [deal, setDeal] = useState<ReturnType<typeof parseRequest>['deal'] | null>(null);
  const [approval, setApproval] = useState<HandoffApproval | null>(null);
  const [status, setStatus] = useState<string>('Create a temporary account, or select a request for an account already open in this tab.');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawHash, setWithdrawHash] = useState<string | null>(null);

  function createIdentity() {
    setError(null);
    const fresh = Keypair.random();
    setKeypair(fresh);
    setRequest(null);
    setRequestText(null);
    setApproval(null);
    setWithdrawHash(null);
    setStatus(`Temporary ${role} account created in this tab. Share the public address privately with the host. The private key stays in memory and is lost on reload.`);
  }

  async function chooseRequest(file: File | undefined) {
    setError(null);
    setApproval(null);
    try {
      if (!keypair) throw new HandoffError('Create or keep your temporary account open first.');
      const text = await readTextFile(file);
      const parsed = parseRequest(text, loaded.manifest, loaded.specs, keypair.publicKey(), role);
      setRequestText(text);
      setRequest(parsed.request);
      setDeal(parsed.deal);
      setStatus('Request validated against the live contract interface. Review the terms, then approve or decline.');
    } catch (err) {
      setRequest(null);
      setDeal(null);
      setRequestText(null);
      setError(err instanceof Error ? err.message : 'Could not read the request.');
    }
  }

  async function approve() {
    if (!keypair || !requestText) return;
    setBusy(true);
    setError(null);
    try {
      const result = await approveGuestRequest(requestText, keypair, loaded.manifest, loaded.specs, role);
      setApproval(result.approval);
      downloadJson(`relay-approval-${role}.json`, result.approval);
      setStatus('Approval signed and downloaded. Send the JSON file privately to the host, then delete the downloaded file after use.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign the request.');
    } finally {
      setBusy(false);
    }
  }

  function decline() {
    setApproval(null);
    setStatus('Declined. No signature was created and no file was exported. Tell the host to request fresh terms.');
  }

  async function withdraw() {
    if (!keypair || !deal || role !== 'seller') return;
    setBusy(true);
    setError(null);
    try {
      const result = await withdrawGuestOffer(loaded.server, loaded.manifest, loaded.specs, keypair, deal.event, deal.end);
      if (result.poll.status !== 'SUCCESS') throw new HandoffError('The withdrawal is not confirmed yet. Keep the transaction reference and check again.');
      setWithdrawHash(result.hash);
      setStatus('VIP offer withdrawn on Testnet. The exchange can no longer settle; the host will see the closed offer.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw the offer.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="join-panel" aria-labelledby="join-heading">
      <p className="eyebrow">Three-browser mode · {role === 'buyer' ? 'GA buyer' : 'VIP seller'}</p>
      <h1 id="join-heading">{role === 'buyer' ? 'Buy GA' : 'Sell VIP'}</h1>
      <p className="lede">Your temporary account lives only in this tab. Keep it open. You only sign for this fictional edition, and no private key or signed approval is sent to a server.</p>
      <ol className="join-steps">
        <li><strong>Create a temporary account.</strong> Share only the public address privately with the host before passes are issued.</li>
        <li><strong>Open the request file.</strong> Check the exact pass, amount and ledger deadline from the live deployment.</li>
        <li><strong>Approve or decline.</strong> Approval downloads one signed JSON file. A shared approval can be used until the deal expires or closes.</li>
      </ol>
      {!keypair ? (
        <button type="button" className="primary-button" onClick={createIdentity}>Create temporary {role} account</button>
      ) : (
        <>
          <div className="identity-box">
            <p className="eyebrow">Your public address · share only this</p>
            <code>{keypair.publicKey()}</code>
            <div className="button-row"><button type="button" className="secondary-button" onClick={() => void navigator.clipboard?.writeText(keypair.publicKey()).catch(() => undefined)}>Copy address</button></div>
          </div>
          <div className="field">
            <label htmlFor="request-file">Open relay-request.json from the host</label>
            <input id="request-file" type="file" accept=".json,application/json" onChange={(event) => void chooseRequest(event.target.files?.[0])} disabled={busy} />
          </div>
        </>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <p className="status-line" role="status">{status}</p>
      {request && deal && (
        <div className="request-review">
          <h2>{role === 'buyer' ? 'GA-01' : 'VIP-01'} · {formatAmount(role === 'buyer' ? deal.g : deal.v)} test XLM</h2>
          <dl className="terms-list">
            <div><dt>Edition</dt><dd>{deal.event}</dd></div>
            {role === 'buyer' && <><div><dt>You pay</dt><dd>{formatAmount(deal.g)} test XLM</dd></div><div><dt>You receive</dt><dd>GA-01 if the complete exchange settles</dd></div></>}
            {role === 'seller' && <><div><dt>You transfer</dt><dd>VIP-01 if the complete exchange settles</dd></div><div><dt>You receive net</dt><dd>{formatAmount(deal.v - (deal.v * BigInt(deal.royalty)) / 10_000n)} test XLM</dd></div></>}
            <div><dt>Upgrader adds</dt><dd>{formatAmount(deal.v - (deal.g - (deal.g * BigInt(deal.royalty)) / 10_000n))} test XLM</dd></div>
            <div><dt>Royalties</dt><dd>{deal.royalty / 100}% seller-side on each sale</dd></div>
            <div><dt>Approval expires</dt><dd>Ledger {deal.end} (inclusive)</dd></div>
          </dl>
          {approval ? (
            <div className="signed-status" role="status">
              <h3>Signed approval exported</h3>
              <p>You signed as the {role === 'buyer' ? 'GA buyer' : 'VIP seller'}. Your approval file is ready and remains usable until ledger {deal.end} or earlier on-chain closure. {role === 'buyer' ? 'A buyer cannot recall an issued approval.' : 'As seller, you can still submit a genuine on-chain withdrawal from this tab; whichever transaction lands first controls.'}</p>
              <div className="button-row">
                {role === 'seller' && <button type="button" className="text-button danger" onClick={() => void withdraw()} disabled={busy}>Withdraw VIP offer</button>}
                <a className="secondary-link" href={`#case/${deal.event}`} target="_blank" rel="noreferrer">Open public case in a new tab</a>
              </div>
              <p className="fine-print">Approval file: relay-approval-{role}.json. Delete it after the host confirms the result. Reopening or declining this form does not revoke an exported signature.</p>
            </div>
          ) : (
            <div className="button-row">
              <button type="button" className="primary-button" onClick={() => void approve()} disabled={busy}>{busy ? 'Signing…' : `Approve as ${role === 'buyer' ? 'GA buyer' : 'VIP seller'}`}</button>
              <button type="button" className="text-button danger" onClick={decline} disabled={busy}>Decline without signing</button>
              {role === 'seller' && <button type="button" className="text-button danger" onClick={() => void withdraw()} disabled={busy}>Withdraw VIP offer</button>}
            </div>
          )}
          <p className="fine-print">This is fictional Testnet admission, not a real venue ticket. The host cannot sign for your role; your temporary private key stays in this tab.</p>
          {withdrawHash && <p className="hash-line">Withdrawal confirmed: <a href={`https://stellar.expert/explorer/testnet/tx/${withdrawHash}`} target="_blank" rel="noreferrer">view transaction</a></p>}
        </div>
      )}
      <p className="fine-print"><a href="#upgrade">Back to the one-tab example</a> · <a href="#host">Host setup for three browsers</a></p>
    </section>
  );
}

export function HostSeparate({ loaded }: { loaded: LoadedForHandoff }) {
  const [buyerAddress, setBuyerAddress] = useState('');
  const [sellerAddress, setSellerAddress] = useState('');
  const [profile, setProfile] = useState(0);
  const [hostCase, setHostCase] = useState<HostCase | null>(null);
  const [prepared, setPrepared] = useState<PreparedHost | null>(null);
  const [buyerApproval, setBuyerApproval] = useState('');
  const [sellerApproval, setSellerApproval] = useState('');
  const [status, setStatus] = useState('Paste the two guest public addresses from their tabs. The host controls only the upgrader and the temporary fee accounts.');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hash, setHash] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [endLedger, setEndLedger] = useState<number | null>(null);

  async function createCase() {
    setBusy(true);
    setError(null);
    setHash(null);
    setPrepared(null);
    try {
      const made = await createExternalCase(loaded.server, loaded.manifest, loaded.specs, profile, buyerAddress.trim(), sellerAddress.trim(), loaded.baseReserve);
      setHostCase(made);
      setConsent(false);
      setEndLedger((await loaded.server.getLatestLedger()).sequence + 120);
      setStatus('Two original passes issued to the separate accounts. Review the exact host terms, explicitly approve as upgrader, then prepare requests.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the separate case.');
    } finally {
      setBusy(false);
    }
  }

  async function prepare() {
    if (!hostCase) return;
    setBusy(true);
    setError(null);
    try {
      const deadline = endLedger ?? (await loaded.server.getLatestLedger()).sequence + 120;
      if (deadline <= (await loaded.server.getLatestLedger()).sequence) throw new HandoffError('The request window expired. Start a fresh separate case.');
      const ready = await prepareHostSettlement(loaded.server, loaded.manifest, loaded.specs, hostCase, deadline);
      setPrepared(ready);
      setStatus('Requests prepared. Download each JSON file and send it privately to the matching guest.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare the requests.');
    } finally {
      setBusy(false);
    }
  }

  async function choose(file: File | undefined, setter: (text: string) => void) {
    setError(null);
    try { setter(await readTextFile(file)); } catch (err) { setError(err instanceof Error ? err.message : 'Could not read the approval file.'); }
  }

  async function complete() {
    if (!prepared || !hostCase) return;
    setBusy(true);
    setError(null);
    try {
      const result = await completeHostSettlement(loaded.server, loaded.manifest, loaded.specs, prepared, buyerApproval, sellerApproval, hostCase.host);
      if (result.poll.status !== 'SUCCESS') {
        setStatus('The exchange is not confirmed. Check the public reference; do not submit again.');
        if (result.error) setError(result.error);
      } else {
        setHash(result.hash);
        setStatus('Confirmed on Testnet. Both existing passes moved and the seller received the agreed net.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete the exchange.');
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setHostCase(null); setPrepared(null); setBuyerApproval(''); setSellerApproval(''); setHash(null); setError(null); setConsent(false); setEndLedger(null); setStatus('Paste fresh guest addresses to start another separate case.');
  }

  return (
    <section className="join-panel" aria-labelledby="host-heading">
      <p className="eyebrow">Host · three-browser mode</p>
      <h1 id="host-heading">Collect two guest approvals.</h1>
      <p className="lede">The host holds the upgrader key and a temporary fee account. The buyer and seller each create their own account in their own tab. Files are transferred privately by you; there is no upload server.</p>
      {!hostCase ? (
        <>
          <div className="field"><label htmlFor="buyer-address">Buyer’s public address (G…)</label><input id="buyer-address" value={buyerAddress} onChange={(e) => setBuyerAddress(e.target.value)} autoComplete="off" spellCheck={false} /></div>
          <div className="field"><label htmlFor="seller-address">Seller’s public address (G…)</label><input id="seller-address" value={sellerAddress} onChange={(e) => setSellerAddress(e.target.value)} autoComplete="off" spellCheck={false} /></div>
          <div className="field"><label htmlFor="host-profile">Offer profile</label><select id="host-profile" value={profile} onChange={(e) => setProfile(Number(e.target.value))}>{PROFILES.filter((item) => item.id <= 2).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div>
          <button type="button" className="primary-button" onClick={() => void createCase()} disabled={busy || !buyerAddress.trim() || !sellerAddress.trim()}>{busy ? 'Funding and issuing…' : 'Create separate case'}</button>
        </>
      ) : (
        <>
          <p className="fine-print">Edition {hostCase.issued.event.toString()} · GA to buyer · VIP to seller. <a href={`#case/${hostCase.issued.event}`} target="_blank" rel="noreferrer">Public case reference (new tab)</a></p>
          {!prepared ? (
            <div className="host-consent">
              <h2>Approve your exact terms as upgrader</h2>
              <dl className="terms-list">
                <div><dt>You give</dt><dd>GA-01 to the buyer, and the extra amount below</dd></div>
                <div><dt>You receive</dt><dd>VIP-01 only if the complete exchange settles</dd></div>
                <div><dt>GA sale credit</dt><dd>{formatAmount(BigInt(hostCase.issued.ga_face) - (BigInt(hostCase.issued.ga_face) * BigInt(hostCase.issued.royalty)) / 10_000n)} test XLM</dd></div>
                <div><dt>Your extra payment</dt><dd>{formatAmount(BigInt(hostCase.issued.vip_face) - (BigInt(hostCase.issued.ga_face) - (BigInt(hostCase.issued.ga_face) * BigInt(hostCase.issued.royalty)) / 10_000n))} test XLM</dd></div>
                <div><dt>Seller net</dt><dd>{formatAmount(BigInt(hostCase.issued.vip_face) - (BigInt(hostCase.issued.vip_face) * BigInt(hostCase.issued.royalty)) / 10_000n)} test XLM</dd></div>
                <div><dt>Royalties</dt><dd>{hostCase.issued.royalty / 100}% seller-side on both sales</dd></div>
                <div><dt>Approval deadline</dt><dd>Ledger {endLedger ?? 'pending'} (inclusive)</dd></div>
              </dl>
              <label className="consent-check" htmlFor="host-consent">
                <input id="host-consent" type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} disabled={busy} />
                <span>I approve these exact rights, extra payment, royalties and deadline as the upgrader.</span>
              </label>
              <div className="button-row">
                <button type="button" className="primary-button" onClick={() => void prepare()} disabled={busy || !consent}>{busy ? 'Signing and preparing…' : 'Approve as upgrader and prepare requests'}</button>
              </div>
            </div>
          ) : (
            <>
              <div className="button-row">
                <button type="button" className="secondary-button" onClick={() => downloadJson('relay-request-buyer.json', prepared.requests.buyer)}>Download buyer request</button>
                <button type="button" className="secondary-button" onClick={() => downloadJson('relay-request-seller.json', prepared.requests.seller)}>Download seller request</button>
              </div>
              <div className="field"><label htmlFor="buyer-approval">Open buyer’s approval JSON</label><input id="buyer-approval" type="file" accept=".json,application/json" onChange={(e) => void choose(e.target.files?.[0], setBuyerApproval)} disabled={busy} /></div>
              <div className="field"><label htmlFor="seller-approval">Open seller’s approval JSON</label><input id="seller-approval" type="file" accept=".json,application/json" onChange={(e) => void choose(e.target.files?.[0], setSellerApproval)} disabled={busy} /></div>
              <div className="button-row"><button type="button" className="primary-button" onClick={() => void complete()} disabled={busy || !buyerApproval || !sellerApproval || Boolean(hash)}>{busy ? 'Checking approvals…' : hash ? 'Exchange completed' : 'Complete exchange'}</button></div>
            </>
          )}
          {hash && <p className="hash-line">Confirmed transaction: <a href={`https://stellar.expert/explorer/testnet/tx/${hash}`} target="_blank" rel="noreferrer">view on Stellar Expert</a></p>}
          <div className="button-row"><button type="button" className="text-button" onClick={reset} disabled={busy}>Start another separate case</button></div>
        </>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <p className="status-line" role="status">{status}</p>
      <p className="fine-print">Testnet only. Guest tabs keep their keys in memory; if a tab closes, start a fresh case. Never send a private key. Signed approvals are capabilities for this exact deal until it expires or closes. <a href="#join/buyer">Buyer tab</a> · <a href="#join/seller">Seller tab</a> · <a href="#upgrade">One-tab example</a></p>
    </section>
  );
}
