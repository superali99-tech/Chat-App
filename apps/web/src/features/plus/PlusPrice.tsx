import { Check } from 'lucide-react';
import { boughtDirectly, type usePlus } from '../../lib/plus';

export type Offer = NonNullable<ReturnType<typeof usePlus>['offer']>;

/** The offer while it runs (and is cheaper than the regular price). */
export const promoOf = (offer: Offer | null) => (offer?.promo && offer.regularPrice && offer.regularPrice !== offer.price ? offer.promo : null);

/** The last day of an offer that ends at `until` (e.g. midnight after 31 December): "31.12." */
export const lastDay = (until: string) => new Date(Date.parse(until) - 1).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });

/** The price of Plus. With a yearly plan: the two to choose from; during an offer also the regular price crossed out. */
export function PlusPrice({ offer, plan, onPlan, plain }: { offer: Offer; plan: 'month' | 'year'; onPlan: (p: 'month' | 'year') => void; plain?: boolean }) {
  const promo = promoOf(offer);
  const direct = boughtDirectly(offer);
  const y = offer.year;
  if (!y)
    return (
      <div className={`plus-price${promo ? ' promo' : ''}`}>
        {promo && (
          <div className="tag">
            {promo.label} · nur bis {lastDay(promo.until)}
          </div>
        )}
        <div className="amount">
          <b>{offer.price}</b>
          {promo && <s aria-label={`statt ${offer.regularPrice}`}>{offer.regularPrice}</s>}
          <span>{direct ? 'für einen Monat' : 'pro Monat'}</span>
        </div>
        <div className="note">{direct ? 'Ohne Bankkarte. Endet von selbst.' : promo ? 'Wer jetzt abonniert, behält den Angebotspreis.' : 'Jederzeit kündbar.'}</div>
      </div>
    );
  return (
    <div className={`plus-plans${plain ? ' plain' : ''}`} role="radiogroup" aria-label="Abo wählen">
      <button role="radio" aria-checked={plan === 'year'} className={plan === 'year' ? 'on' : ''} onClick={() => onPlan('year')}>
        {y.savePercent > 0 && <span className="save">Spare {y.savePercent} %</span>}
        <span className="mark">{plan === 'year' && <Check size={14} strokeWidth={3.4} />}</span>
        <span className="nm">Ein Jahr</span>
        <span className="pr">{y.price}</span>
        <span className="per">nur {y.perMonth} im Monat</span>
      </button>
      <button role="radio" aria-checked={plan === 'month'} className={plan === 'month' ? 'on' : ''} onClick={() => onPlan('month')}>
        {promo && <span className="save">{promo.label}</span>}
        <span className="mark">{plan === 'month' && <Check size={14} strokeWidth={3.4} />}</span>
        <span className="nm">Ein Monat</span>
        <span className="pr">{offer.price}</span>
        <span className="per">{promo ? <s>{offer.regularPrice}</s> : direct ? 'endet von selbst' : 'jeden Monat kündbar'}</span>
      </button>
    </div>
  );
}
