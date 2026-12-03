/** Device-local accessibility preferences (Settings → Accessibility). */
export interface A11y {
  reduceMotion: boolean;
  highContrast: boolean;
  largeTargets: boolean;
}

export function a11yPrefs(): A11y {
  try {
    return { reduceMotion: false, highContrast: false, largeTargets: false, ...JSON.parse(localStorage.getItem('verda.a11y') || '{}') };
  } catch {
    return { reduceMotion: false, highContrast: false, largeTargets: false };
  }
}

export function applyA11y(p = a11yPrefs()) {
  const d = document.documentElement.dataset;
  if (p.reduceMotion) d.reduceMotion = '1';
  else delete d.reduceMotion;
  if (p.highContrast) d.contrast = 'high';
  else delete d.contrast;
  if (p.largeTargets) d.largeTargets = '1';
  else delete d.largeTargets;
}
