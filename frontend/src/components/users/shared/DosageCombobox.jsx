import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import './DosageCombobox.css'

export default function DosageCombobox({ value, onChange, options, disabled = false, label = 'Dosage', name = 'dosage', maxLength = 50, required = true, placeholder, disabledPlaceholder = 'Select type first' }) {
  const id = useId()
  const input = useRef(null)
  const menu = useRef(null)
  const [open, setOpen] = useState(false)
  const [showAll, setShowAll] = useState(true)
  const [active, setActive] = useState(-1)
  const [placement, setPlacement] = useState(null)
  const matching = showAll ? options : options.filter((option) => option.toLowerCase().replace(/\s+/g, '')
    .includes(value.trim().toLowerCase().replace(/\s+/g, '')))
  const expanded = open && !disabled

  useEffect(() => {
    if (!expanded) return undefined
    const place = () => {
      const rect = input.current.getBoundingClientRect()
      const below = window.innerHeight - rect.bottom - 8
      const above = rect.top - 8
      const upward = below < 180 && above > below
      setPlacement({
        target: input.current.closest('dialog') || document.body,
        style: {
          position: 'fixed', left: rect.left, width: rect.width,
          maxHeight: Math.max(60, Math.min(224, upward ? above : below)),
          ...(upward ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
        },
      })
    }
    const outside = (event) => {
      if (!input.current?.parentElement.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(input.current)
    const dialog = input.current.closest('dialog')
    if (dialog) observer.observe(dialog)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [expanded, matching.length])

  useEffect(() => {
    menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const choose = (option) => {
    onChange(option)
    setOpen(false)
    setActive(-1)
  }
  const showOptions = () => { setShowAll(true); setActive(-1); setOpen(true) }

  return <div className="dosage-combobox">
    <input ref={input} type="text" name={name} value={value} maxLength={maxLength} required={required} disabled={disabled}
      role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={expanded}
      aria-controls={expanded ? `${id}-list` : undefined}
      aria-activedescendant={expanded && matching[active] ? `${id}-${active}` : undefined}
      autoComplete="off" placeholder={disabled ? disabledPlaceholder : placeholder || `Select or type ${label.toLowerCase()}`}
      onFocus={() => { if (!open) showOptions() }} onClick={() => { if (!open) showOptions() }} onBlur={() => setOpen(false)}
      onChange={(event) => { onChange(event.target.value); setShowAll(false); setActive(-1); setOpen(true) }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (!expanded) {
            showOptions()
            setActive(event.key === 'ArrowDown' ? 0 : options.length - 1)
          } else {
            setActive((index) => event.key === 'ArrowDown' ? Math.min(matching.length - 1, index + 1)
              : index <= 0 ? matching.length - 1 : index - 1)
          }
        } else if (event.key === 'Enter' && expanded && !event.nativeEvent.isComposing) {
          event.preventDefault()
          if (matching[active]) choose(matching[active])
          else setOpen(false)
        } else if (event.key === 'Escape' && expanded) {
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
        } else if (event.key === 'Tab') setOpen(false)
      }} />
    <button className="dosage-combobox-toggle" type="button" disabled={disabled} tabIndex={-1}
      aria-label={`${expanded ? 'Hide' : 'Show'} ${label.toLowerCase()} options`} aria-expanded={expanded}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => {
        input.current.focus({ preventScroll: true })
        if (expanded) setOpen(false)
        else showOptions()
      }}><ChevronDown size={17} aria-hidden="true" /></button>
    {expanded && placement && createPortal(<div ref={menu} id={`${id}-list`} role="listbox" aria-label={`${label} options`}
      className="dosage-combobox-options" style={placement.style}>
      {matching.map((option, index) => <div key={option} id={`${id}-${index}`} role="option" aria-selected={index === active}
        onPointerDown={(event) => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(option)}>
        {option}
      </div>)}
      {!matching.length && <p>No matching suggestion. You can use the {label.toLowerCase()} you typed.</p>}
    </div>, placement.target)}
  </div>
}
