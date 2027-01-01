import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { runEffect, useEffectLayer } from '../lib/effects';

/** Message effects play over the whole app; taps go through to what is below. */
export function EffectLayer() {
  const { effect, n } = useEffectLayer();
  const ref = useRef<HTMLCanvasElement>(null);
  const { pathname } = useLocation();
  // it belongs to what it was started on, so it ends when another page opens
  useEffect(() => () => useEffectLayer.setState({ effect: null }), [pathname]);
  useEffect(() => {
    if (!effect || !ref.current) return;
    return runEffect(ref.current, effect, () => useEffectLayer.setState({ effect: null }));
  }, [effect, n]);
  return effect ? <canvas key={n} ref={ref} className="effect-layer" aria-hidden="true" /> : null;
}
