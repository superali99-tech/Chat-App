import { getLockConfig, verifyBiometric, verifySecret } from '../../lib/applock';
import { promptDialog } from '../../components/ui';
import { toast } from '../../lib/store';

let grantedUntil = 0;

export function lockedAccessGranted() {
  return Date.now() < grantedUntil;
}

/** Locked chats require the app lock (biometrics or PIN) every time they are opened. */
export async function requestLockedAccess(): Promise<boolean> {
  const cfg = await getLockConfig();
  if (cfg.biometricId && (await verifyBiometric(cfg.biometricId))) {
    grantedUntil = Date.now() + 5 * 60_000;
    return true;
  }
  if (cfg.pin) {
    const pin = await promptDialog('Gesperrte Chats', { text: 'Gib deine App-Sperre-PIN ein.', inputType: 'password', placeholder: 'PIN' });
    if (pin && (await verifySecret(pin, cfg.pin))) {
      grantedUntil = Date.now() + 5 * 60_000;
      return true;
    }
    if (pin) toast('Falsche PIN', 'error');
    return false;
  }
  toast('Richte zuerst eine App-Sperre ein (Einstellungen → Datenschutz → App-Sperre).', 'error');
  return false;
}
