/** "Frohes neues Jahr 2027!" on Chats, until it is closed or January is over (lib/newYear.ts). */
import { useState } from 'react';
import { X } from 'lucide-react';
import { closeNewYearCard, newYear, newYearCardClosed } from '../lib/newYear';

export function NewYearCard() {
  const [year] = useState(() => newYear());
  const [closed, setClosed] = useState(() => year === null || newYearCardClosed(year));
  if (year === null || closed) return null;
  return (
    <div className="ny-card" role="note">
      <span className="ny-burst a" aria-hidden="true" />
      <span className="ny-burst b" aria-hidden="true" />
      <span className="ny-burst c" aria-hidden="true" />
      <div className="titles">
        <div className="t">
          Frohes neues Jahr <b>{year}</b>
        </div>
        <div className="s">Alles Gute und viele schöne Momente wünscht dir Verda.</div>
      </div>
      <button
        className="x"
        aria-label="Neujahrsgruß schließen"
        onClick={() => {
          closeNewYearCard(year);
          setClosed(true);
        }}
      >
        <X size={18} />
      </button>
    </div>
  );
}
