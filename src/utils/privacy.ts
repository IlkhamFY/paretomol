/**
 * Privacy preference for external molecule lookups (PubChem 3D conformers &
 * optional name resolution). Automatic 3D conformers are enabled by default
 * for a seamless out-of-the-box experience; enabling Strict Offline Mode
 * disables all PubChem requests.
 */

const STRICT_OFFLINE_KEY = 'paretomol_strict_offline';
const LEGACY_ALLOW_KEY = 'paretomol_allow_external_lookups';

export function isStrictOfflineMode(): boolean {
  try {
    return localStorage.getItem(STRICT_OFFLINE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setStrictOfflineMode(offline: boolean): void {
  try {
    localStorage.setItem(STRICT_OFFLINE_KEY, String(offline));
    localStorage.setItem(LEGACY_ALLOW_KEY, String(!offline));
  } catch {
    // storage unavailable
  }
}

export function getAllowExternalLookups(): boolean {
  return !isStrictOfflineMode();
}

export function setAllowExternalLookups(allow: boolean): void {
  setStrictOfflineMode(!allow);
}
