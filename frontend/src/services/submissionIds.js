export function createSubmissionId() {
  // getRandomValues is also available when the local workspace uses HTTP.
  const parts = crypto.getRandomValues(new Uint8Array(16))
  parts[6] = (parts[6] & 15) | 64
  parts[8] = (parts[8] & 63) | 128
  const hex = Array.from(parts, (part) => part.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
