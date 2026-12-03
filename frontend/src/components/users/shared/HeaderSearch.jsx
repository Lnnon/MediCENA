import { useId, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './HeaderSearch.css'

export default function HeaderSearch({ role, pages = [] }) {
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const resultsId = useId()
  const results = useRef(null)
  const input = useRef(null)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const searching = focused && words.length > 0

  const matches = pages.filter((page) => typeof page.onSelect === 'function').filter((item) => {
    const text = [item.label, item.keywords].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
  function open(item) {
    setFocused(false)
    setQuery('')
    item.onSelect()
  }

  return <div className="workspace-header-search" onBlur={(e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false)
  }}>
    <form role="search" onSubmit={(e) => { e.preventDefault(); if (words.length && matches[0]) open(matches[0]) }}>
      <Search size={16} aria-hidden="true" />
      <input ref={input} type="search" aria-label={'Search ' + role + ' workspace'} placeholder="Search workspace pages…" aria-controls={searching ? resultsId : undefined}
        value={query} onFocus={() => setFocused(true)} onChange={(e) => { setQuery(e.target.value); setFocused(true) }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setFocused(false)
          if (e.key === 'ArrowDown' && searching && matches.length) { e.preventDefault(); results.current?.querySelector('button')?.focus() }
        }} />
    </form>
    {searching && <div ref={results} id={resultsId} className="workspace-header-results" aria-label="Matching workspace pages" onKeyDown={(e) => {
      if (e.key === 'Escape') { input.current?.focus(); setFocused(false); e.preventDefault() }
      if (e.key === 'ArrowDown') { e.preventDefault(); e.target.nextElementSibling?.focus() }
      if (e.key === 'ArrowUp') { e.preventDefault(); (e.target.previousElementSibling || input.current)?.focus() }
    }}>
      {matches.map((item) => <button key={item.label} type="button" onClick={() => open(item)}>
        <small>Page</small>{item.label}
      </button>)}
      {!matches.length && <p role="status">No matching pages.</p>}
    </div>}
  </div>
}
