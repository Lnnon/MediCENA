import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { PageLoadingContext } from './pageNavigation'
import { pageLoading } from '../../../services/pageLoading'
import './PageLoadingProvider.css'

function PageLoadingPopup() {
  const dialogRef = useRef(null)

  useEffect(() => {
    const dialog = dialogRef.current
    const preventCancel = (event) => event.preventDefault()
    dialog.addEventListener('cancel', preventCancel)
    dialog.showModal()
    return () => {
      dialog.removeEventListener('cancel', preventCancel)
      dialog.close()
    }
  }, [])

  return (
    <dialog ref={dialogRef} className="page-loading-popup" aria-label="Page loading" closedby="none">
      <span className="page-loading-spinner" aria-hidden="true" />
      <p role="status">Loading page data…</p>
    </dialog>
  )
}

export default function PageLoadingProvider({ children }) {
  const loading = useSyncExternalStore(pageLoading.subscribe, pageLoading.getSnapshot)

  const setPageLoading = useCallback((show) => {
    if (show) pageLoading.begin()
    else pageLoading.cancel()
  }, [])

  useEffect(() => () => pageLoading.cancel(), [])

  return (
    <PageLoadingContext.Provider value={setPageLoading}>
      {children}
      {loading && <PageLoadingPopup />}
    </PageLoadingContext.Provider>
  )
}
