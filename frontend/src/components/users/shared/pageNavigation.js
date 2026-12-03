import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { applicationPath, syncPageAddress, workspacePage, workspacePath } from '../../../services/pageRoutes'

export const PageLoadingContext = createContext(() => {})

export function usePageNavigation(initialPage, { role, application = false } = {}) {
  const [page, setPage] = useState(() => role ? workspacePage(role, window.location)
    : typeof initialPage === 'function' ? initialPage() : initialPage)
  const currentPage = useRef(page)
  const setPageLoading = useContext(PageLoadingContext)

  const navigate = useCallback((nextPage, { loading = true } = {}) => {
    if (role || application) {
      syncPageAddress(role ? workspacePath(role, nextPage) : applicationPath(nextPage, window.location))
    }
    if (nextPage === currentPage.current && loading) return
    currentPage.current = nextPage
    setPageLoading(loading)
    setPage(nextPage)
  }, [application, role, setPageLoading])

  useEffect(() => {
    if (role || application) {
      syncPageAddress(role ? workspacePath(role, page) : applicationPath(page, window.location), { replace: true })
    }
  }, [application, page, role])

  useEffect(() => {
    if (!role && !application) return undefined
    const restorePage = () => {
      const nextPage = role ? workspacePage(role, window.location)
        : typeof initialPage === 'function' ? initialPage() : initialPage
      const changed = nextPage !== currentPage.current
      currentPage.current = nextPage
      if (changed) setPageLoading(Boolean(role))
      setPage(nextPage)
      if (application) syncPageAddress(applicationPath(nextPage, window.location), { replace: true })
    }
    window.addEventListener('popstate', restorePage)
    window.addEventListener('hashchange', restorePage)
    return () => {
      window.removeEventListener('popstate', restorePage)
      window.removeEventListener('hashchange', restorePage)
    }
  }, [application, initialPage, role, setPageLoading])

  return [page, navigate]
}
