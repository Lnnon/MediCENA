// A LAN HTTP address is not a secure context, even when the server is local.
// Native file-input capture remains a user-initiated alternative on phones.
export function supportsLiveCamera(environment = globalThis) {
  return environment.isSecureContext === true
    && typeof environment.navigator?.mediaDevices?.getUserMedia === 'function'
}
