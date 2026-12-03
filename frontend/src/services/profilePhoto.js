import { useEffect, useSyncExternalStore } from 'react'
import api from '../api'
import { getAccessToken, getStoredUser } from './authUser'

const photoChanged = 'mediflow:profile-photo-changed'
const accountPhotos = new Map()

function photoKey(user) {
  const account = user?.id ?? user?.username
  return account ? `mediflow_profile_image_${account}` : ''
}

function subscribe(listener) {
  window.addEventListener(photoChanged, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(photoChanged, listener)
    window.removeEventListener('storage', listener)
  }
}

export function useProfilePhoto(user) {
  const key = photoKey(user)
  const token = getAccessToken()
  const ownAccount = Boolean(user?.id && user.id === getStoredUser()?.id && token && user.role !== 'patient')
  useEffect(() => {
    if (!key || !ownAccount) return undefined
    let entry = accountPhotos.get(key)
    if (!entry) {
      entry = { subscribers: 0, url: '', controller: new AbortController() }
      accountPhotos.set(key, entry)
      api.get('auth/face-photo/', { responseType: 'blob', signal: entry.controller.signal }).then(({ data }) => {
        if (entry.controller.signal.aborted || accountPhotos.get(key) !== entry) return
        entry.url = URL.createObjectURL(data)
        window.dispatchEvent(new Event(photoChanged))
      }).catch(() => { /* Older accounts may not have a saved face photo. */ })
    }
    entry.subscribers += 1
    return () => {
      entry.subscribers -= 1
      if (entry.subscribers) return
      entry.controller.abort()
      if (entry.url) URL.revokeObjectURL(entry.url)
      if (accountPhotos.get(key) === entry) accountPhotos.delete(key)
    }
  }, [key, ownAccount, token])
  return useSyncExternalStore(subscribe, () => {
    try {
      return key ? localStorage.getItem(key) || (ownAccount ? accountPhotos.get(key)?.url : '') || '' : ''
    } catch {
      return (ownAccount && accountPhotos.get(key)?.url) || ''
    }
  })
}

export function saveProfilePhoto(user, image) {
  const key = photoKey(user)
  if (!key) throw new Error('Profile account is unavailable.')
  localStorage.setItem(key, image)
  window.dispatchEvent(new Event(photoChanged))
}
