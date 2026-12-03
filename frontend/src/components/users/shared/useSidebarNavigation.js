import { useState } from 'react'

export default function useSidebarNavigation(activePage) {
  const [expansion, setExpansion] = useState({ page: activePage, overrides: {} })
  const [selectedShortcut, setSelectedShortcut] = useState('')

  if (expansion.page !== activePage) {
    setExpansion({ page: activePage, overrides: {} })
  }

  const getCurrentChild = (children) => (
    children?.find((child) => child.page === activePage && child.label === selectedShortcut)
    ?? children?.find((child) => child.page === activePage)
  )

  const isGroupExpanded = (label, currentChild) => expansion.overrides[label] ?? Boolean(currentChild)
  const setGroupExpanded = (label, expanded) => {
    setExpansion((current) => ({
      page: activePage,
      overrides: { ...current.overrides, [label]: expanded },
    }))
  }

  return { getCurrentChild, isGroupExpanded, setGroupExpanded, setSelectedShortcut }
}
