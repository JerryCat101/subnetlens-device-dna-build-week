export function getBuildInfo() {
  if (typeof window === 'undefined') return {};
  return window.electronAPI?.buildInfo || {};
}

export function isDeviceDnaEdition() {
  const info = getBuildInfo();
  return info.edition === 'device-dna' && info.deviceDnaEnabled === true;
}

export function isJudgeDemoAvailable() {
  return isDeviceDnaEdition() && getBuildInfo().judgeDemoEnabled === true;
}

