export async function prepareQrCamera(track) {
  const capabilities = track?.getCapabilities?.() || {}
  if (capabilities.focusMode?.includes('continuous')) {
    try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }) }
    catch { /* Keep scanning when a phone rejects optional focus controls. */ }
  }
  return {
    zoom: capabilities.zoom && capabilities.zoom.max > capabilities.zoom.min ? capabilities.zoom : null,
    torch: capabilities.torch === true,
    currentZoom: track?.getSettings?.().zoom || capabilities.zoom?.min || 1,
  }
}
