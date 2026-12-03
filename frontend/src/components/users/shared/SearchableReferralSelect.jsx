import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './MedicineCombobox.css'

export default function SearchableReferralSelect({ name, items, label, placeholder = 'Search...', required = false, disabled = false, defaultValue = '', value: controlledValue, onValueChange, menuClassName = '' }) {
  const [internalValue, setInternalValue] = useState(defaultValue)
  const value = controlledValue ?? internalValue
  const onChange = (next) => {
    if (controlledValue === undefined) setInternalValue(next)
    onValueChange?.(next)
  }
  const id = useId()
  const input = useRef(null)
  const menu = useRef(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [placement, setPlacement] = useState(null)
  const expanded = open && !disabled
  const options = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()))
  const selected = items.find((item) => String(item.value) === String(value))
  useEffect(() => {
    input.current?.setCustomValidity(!selected && (required || (name && query.trim())) ? 'Select an option from the list.' : '')
  }, [name, selected, required, query])
  const choose = (item) => { onChange(item?.value || ''); setQuery(item?.label || ''); setOpen(false) }
  useEffect(() => {
    if (!expanded) return undefined
    const place = () => {
      const rect = input.current.getBoundingClientRect()
      const below = window.innerHeight - rect.bottom - 8
      const above = rect.top - 8
      const upward = below < 192 && above > below
      setPlacement({
        target: input.current.closest('dialog') || document.body,
        style: {
          position: 'fixed', left: rect.left, width: rect.width,
          maxHeight: Math.max(48, Math.min(192, upward ? above : below)),
          ...(upward ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
        },
      })
    }
    const outside = (event) => { if (!input.current?.parentElement.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false) }
    place()
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [expanded])
  useEffect(() => { menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active])
  return <div className="medicine-combobox">
    {name && <input type="hidden" name={name} value={selected?.value || ''} disabled={disabled} />}
    <input ref={input} id={id} aria-label={label} role="combobox" aria-autocomplete="list" aria-expanded={expanded} aria-controls={expanded ? `${id}-list` : undefined} aria-activedescendant={expanded && options[active] ? `${id}-${active}` : undefined} value={open ? query : selected?.label || ''} disabled={disabled} required={required && !selected} placeholder={placeholder} autoComplete="off"
      onFocus={() => { setQuery(''); setActive(0); setOpen(true) }}
      onClick={() => { if (!open) { setQuery(''); setActive(0); setOpen(true) } }}
      onBlur={() => setOpen(false)}
      onChange={(event) => { setQuery(event.target.value); onChange(''); setActive(0); setOpen(true) }}
      onKeyDown={(event) => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpen(true); setActive((index) => Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))) }
        if (event.key === 'Enter' && open) { event.preventDefault(); if (options[active]) choose(options[active]) }
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false) }
        if (event.key === 'Tab') setOpen(false)
      }} />
    {value && <button className="medicine-combobox-clear" type="button" disabled={disabled} aria-label={`Clear ${label}`} onClick={() => { choose(null); input.current.focus() }}>×</button>}
    {expanded && placement && createPortal(<div ref={menu} id={`${id}-list`} role="listbox" aria-label={`${label} options`} className={`medicine-combobox-options ${menuClassName}`} style={placement.style}>{options.length ? options.map((item, index) => <div key={item.value} id={`${id}-${index}`} role="option" aria-selected={active === index} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}><span>{item.label}</span>{item.description && <small>{item.description}</small>}</div>) : <p>No options found</p>}</div>, placement.target)}
  </div>
}
