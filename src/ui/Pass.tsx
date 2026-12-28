interface PassProps {
  tier: 'GA' | 'VIP';
  label: string;
}

/** Original printed pass object: one pine GA face or sun-yellow VIP face with a stock stub. */
export function Pass({ tier, label }: PassProps) {
  const seat = tier === 'VIP' ? 'VIP-01' : 'GA-01';
  return (
    <div className={`pass ${tier === 'VIP' ? 'pass-vip' : 'pass-ga'}`} role="img" aria-label={`${label}: ${seat}, fictional Quarry Weekender pass, no venue admission`}>
      <div className="pass-face">
        <p className="pass-event">QUARRY / WEEKENDER</p>
        <svg className="pass-art" viewBox="0 0 360 120" aria-hidden="true" focusable="false">
          <path d="M0 104 L0 92 H28 V78 H54 V86 H78 V62 H98 V72 H122 V54 H142 V70 H172 V88 H360 V120 H0 Z" fill="currentColor" opacity="0.9" />
          <path d="M0 112 L52 104 H88 V112 H134 L164 86 H192 L218 98 H360 V120 H0 Z" fill="#C6462C" />
          <circle cx="272" cy="42" r="19" fill="#C6462C" />
          <path d="M190 120 L300 34" stroke="currentColor" strokeWidth="2.5" opacity="0.65" />
          <path d="M20 74 L44 66 L60 70" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.7" />
        </svg>
        <p className="pass-footer">Fictional event · No venue admission</p>
      </div>
      <div className="pass-stub">
        <span className="pass-tier">{tier}</span>
        <span className="pass-seat">{seat}</span>
        <span className="pass-demo">Demo pass</span>
      </div>
    </div>
  );
}
