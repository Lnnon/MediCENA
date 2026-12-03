// The preview uses object-fit: cover and a centered guide. Capture exactly the
// pixels shown inside that guide, rather than the whole camera image.
export function idCaptureBounds({ videoWidth, videoHeight, previewWidth, previewHeight, guideWidth, guideHeight }) {
  if (![videoWidth, videoHeight, previewWidth, previewHeight, guideWidth, guideHeight].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error('Wait for the camera preview before capturing your ID.')
  }
  const scale = Math.max(previewWidth / videoWidth, previewHeight / videoHeight)
  const width = Math.min(videoWidth, guideWidth / scale)
  const height = Math.min(videoHeight, guideHeight / scale)
  return { x: (videoWidth - width) / 2, y: (videoHeight - height) / 2, width, height }
}
