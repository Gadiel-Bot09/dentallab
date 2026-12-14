'use client'
// src/app/(interno)/_components/DatePickerInput.tsx
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isAfter,
  isBefore,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns'
import { es } from 'date-fns/locale'
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react'

const WEEKDAYS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do']

const MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
]

export function parseLocalDate(iso: string | undefined | null): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return null
  }
  return date
}

export function toIsoDate(date: Date): string {
  return format(date, 'yyyy-MM-dd')
}

interface DatePickerInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  min?: string
  max?: string
  rangeStart?: string
  rangeEnd?: string
  disabled?: boolean
  id?: string
  align?: 'left' | 'right'
}

export default function DatePickerInput({
  value,
  onChange,
  placeholder = 'Seleccionar fecha...',
  min,
  max,
  rangeStart,
  rangeEnd,
  disabled = false,
  id,
  align = 'left',
}: DatePickerInputProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  const selectedDate = useMemo(() => parseLocalDate(value), [value])
  const minDate = useMemo(() => parseLocalDate(min), [min])
  const maxDate = useMemo(() => parseLocalDate(max), [max])
  const startRangeDate = useMemo(() => parseLocalDate(rangeStart), [rangeStart])
  const endRangeDate = useMemo(() => parseLocalDate(rangeEnd), [rangeEnd])

  const today = useMemo(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate())
  }, [])

  const [viewMonth, setViewMonth] = useState<Date>(() => {
    const base = selectedDate ?? minDate ?? today
    return startOfMonth(base)
  })

  function toggleOpen() {
    if (disabled) return
    setOpen((prev) => {
      if (!prev) {
        const base = selectedDate ?? minDate ?? today
        setViewMonth(startOfMonth(base))
      }
      return !prev
    })
  }

  // Cerrar al hacer clic afuera o presionar Escape
  useEffect(() => {
    if (!open) return

    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const days = useMemo(() => {
    const monthStart = startOfMonth(viewMonth)
    const monthEnd = endOfMonth(viewMonth)
    const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 })
    const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 })
    return eachDayOfInterval({ start: gridStart, end: gridEnd })
  }, [viewMonth])

  const yearOptions = useMemo(() => {
    const currentYear = today.getFullYear()
    const years: number[] = []
    for (let y = currentYear - 2; y <= currentYear + 5; y++) {
      years.push(y)
    }
    if (!years.includes(viewMonth.getFullYear())) {
      years.push(viewMonth.getFullYear())
      years.sort((a, b) => a - b)
    }
    return years
  }, [today, viewMonth])

  function isDateDisabled(day: Date): boolean {
    if (minDate && isBefore(day, minDate)) return true
    if (maxDate && isAfter(day, maxDate)) return true
    return false
  }

  function handleSelectDay(day: Date) {
    if (isDateDisabled(day)) return
    onChange(toIsoDate(day))
    setOpen(false)
  }

  const todayDisabled = isDateDisabled(today)

  const displayLabel = selectedDate
    ? format(selectedDate, "dd 'de' MMM, yyyy", { locale: es })
    : null

  return (
    <div ref={containerRef} className="relative">
      <div
        id={id}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggleOpen}
        onKeyDown={(e) => {
          if (disabled) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            toggleOpen()
          }
        }}
        className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-950 border rounded-xl text-sm transition-all select-none ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-slate-800'
            : open
            ? 'cursor-pointer border-sky-500 ring-2 ring-sky-500/30'
            : 'cursor-pointer border-slate-700/80 hover:border-sky-500/60'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Calendar className="w-4 h-4 text-sky-400 shrink-0" />
          {displayLabel ? (
            <span className="text-white font-medium truncate capitalize">
              {displayLabel}
            </span>
          ) : (
            <span className="text-slate-500 truncate">{placeholder}</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {value && !disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onChange('')
              }}
              title="Limpiar fecha"
              className="p-0.5 text-slate-500 hover:text-red-400 rounded-md transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="text-[10px] text-sky-400/80 font-medium px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/20">
            Elegir
          </span>
        </div>
      </div>

      {open && !disabled && (
        <div
          role="dialog"
          aria-label="Selector de fecha"
          className={`absolute top-full mt-2 z-50 w-[304px] max-w-[calc(100vw-2rem)] bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl shadow-black/70 p-3.5 ${
            align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          }`}
        >
          {/* Cabecera Mes / Año */}
          <div className="flex items-center justify-between gap-1.5 mb-3">
            <button
              type="button"
              onClick={() => setViewMonth((m) => subMonths(m, 1))}
              className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
              title="Mes anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <select
                value={viewMonth.getMonth()}
                onChange={(e) =>
                  setViewMonth(new Date(viewMonth.getFullYear(), Number(e.target.value), 1))
                }
                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs font-semibold text-white focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                {MONTHS_ES.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                value={viewMonth.getFullYear()}
                onChange={(e) =>
                  setViewMonth(new Date(Number(e.target.value), viewMonth.getMonth(), 1))
                }
                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs font-semibold text-white focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setViewMonth((m) => addMonths(m, 1))}
              className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
              title="Mes siguiente"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Días de la semana */}
          <div className="grid grid-cols-7 gap-1 mb-1.5">
            {WEEKDAYS.map((dayName) => (
              <div
                key={dayName}
                className="text-center text-[11px] font-semibold text-slate-400 py-1"
              >
                {dayName}
              </div>
            ))}
          </div>

          {/* Grilla de días */}
          <div className="grid grid-cols-7 gap-1">
            {days.map((day) => {
              const inMonth = isSameMonth(day, viewMonth)
              const isSelected = selectedDate ? isSameDay(day, selectedDate) : false
              const isToday = isSameDay(day, today)
              const dayDisabled = isDateDisabled(day)

              const isRangeEdge =
                !isSelected &&
                ((startRangeDate && isSameDay(day, startRangeDate)) ||
                  (endRangeDate && isSameDay(day, endRangeDate)))

              const isInRange =
                !isSelected &&
                !isRangeEdge &&
                startRangeDate &&
                endRangeDate &&
                isAfter(day, startRangeDate) &&
                isBefore(day, endRangeDate)

              let cellClasses = 'text-slate-200 hover:bg-slate-800 hover:text-white'
              if (dayDisabled) {
                cellClasses = 'text-slate-700 cursor-not-allowed opacity-40'
              } else if (isSelected) {
                cellClasses =
                  'bg-sky-500 text-white font-bold shadow-md shadow-sky-500/30 hover:bg-sky-400'
              } else if (isRangeEdge) {
                cellClasses =
                  'bg-sky-500/30 text-sky-200 border border-sky-400/50 font-semibold hover:bg-sky-500/40'
              } else if (isInRange) {
                cellClasses = 'bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
              } else if (!inMonth) {
                cellClasses = 'text-slate-600 hover:bg-slate-800/60 hover:text-slate-400'
              }

              return (
                <button
                  key={day.toISOString()}
                  type="button"
                  disabled={dayDisabled}
                  onClick={() => handleSelectDay(day)}
                  className={`h-8 w-full rounded-lg text-xs flex items-center justify-center transition-colors ${cellClasses} ${
                    isToday && !isSelected ? 'ring-1 ring-emerald-400/70' : ''
                  }`}
                >
                  {day.getDate()}
                </button>
              )
            })}
          </div>

          {/* Pie con accesos rápidos */}
          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-slate-800">
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => handleSelectDay(today)}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Ir a hoy
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-slate-400 hover:text-slate-200 transition-colors"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
