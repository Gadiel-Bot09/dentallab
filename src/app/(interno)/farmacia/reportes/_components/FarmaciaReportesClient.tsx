'use client'
// src/app/(interno)/farmacia/reportes/_components/FarmaciaReportesClient.tsx
import { useState } from 'react'
import type { Area, Farmacia, Sede } from '@/types/database'
import ExcelJS from 'exceljs'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'

export interface ConsumoSedeRow {
  sede_id: string
  sede_codigo: string
  sede_nombre: string
  ciudad: string
  centro_costo: string
  areas_activas: number
  cant_despachada: number
  cant_devuelta: number
  valor_despachado: number
  valor_devuelto: number
  gasto_neto: number
}

export interface ConsumoAreaRow {
  area_id: string
  area_codigo: string
  area_nombre: string
  centro_costo: string
  sedes_activas: number
  cant_despachada: number
  cant_devuelta: number
  valor_despachado: number
  valor_devuelto: number
  gasto_neto: number
}

export interface ConsumoSedeAreaRow {
  key: string
  sede_id: string
  sede_codigo: string
  sede_nombre: string
  area_id: string
  area_codigo: string
  area_nombre: string
  centro_costo: string
  cant_despachada: number
  cant_devuelta: number
  valor_despachado: number
  valor_devuelto: number
  gasto_neto: number
}

export interface ConsumoInsumoRow {
  material_id: string
  material_codigo: string
  material_nombre: string
  categoria: string
  unidad: string
  cantidad_neta: number
  valor_neto: number
}

interface Props {
  sedes: Sede[]
  areas: Area[]
  farmacias: Farmacia[]
  consumoPorSede: ConsumoSedeRow[]
  consumoPorArea: ConsumoAreaRow[]
  consumoSedeArea: ConsumoSedeAreaRow[]
  topInsumos: ConsumoInsumoRow[]
  totales: {
    gastoNeto: number
    valorDespachado: number
    valorDevuelto: number
    cantDespachada: number
    cantDevuelta: number
    totalSolicitudes: number
  }
  filtros: {
    desde: string
    hasta: string
    sedeId: string
    farmaciaId: string
    areaId: string
  }
  userName: string
}

type ViewTab = 'todas' | 'sedes' | 'areas' | 'matriz' | 'insumos'

function fmtCOP(v: number) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(v || 0)
}

function calcSharePct(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, (part / total) * 100))
}

export default function FarmaciaReportesClient({
  sedes,
  areas,
  farmacias,
  consumoPorSede,
  consumoPorArea,
  consumoSedeArea,
  topInsumos,
  totales,
  filtros,
  userName,
}: Props) {
  const [activeTab, setActiveTab] = useState<ViewTab>('todas')
  const [isExportingExcel, setIsExportingExcel] = useState(false)
  const [isExportingPDF, setIsExportingPDF] = useState(false)

  const tasaDevolucion =
    totales.valorDespachado > 0
      ? ((totales.valorDevuelto / totales.valorDespachado) * 100).toFixed(1)
      : '0.0'

  const topSede = consumoPorSede[0] || null
  const topArea = consumoPorArea[0] || null

  const activeSedeLabel =
    filtros.sedeId === 'sin_sede'
      ? 'Sin sede (Histórico)'
      : sedes.find((s) => s.id === filtros.sedeId)?.nombre || 'Todas las sedes'
  const activeFarmaciaLabel =
    farmacias.find((f) => f.id === filtros.farmaciaId)?.nombre || 'Todas las farmacias'
  const activeAreaLabel =
    areas.find((a) => a.id === filtros.areaId)?.nombre || 'Todas las áreas'

  const filtrosResumenTexto = `Sede: ${activeSedeLabel} | Farmacia: ${activeFarmaciaLabel} | Área: ${activeAreaLabel}`

  function buildDrillUrl(overrides: { sede_id?: string; area_id?: string }) {
    const params = new URLSearchParams()
    params.set('desde', filtros.desde)
    params.set('hasta', filtros.hasta)
    const nextSede = overrides.sede_id !== undefined ? overrides.sede_id : filtros.sedeId
    const nextArea = overrides.area_id !== undefined ? overrides.area_id : filtros.areaId
    if (nextSede) params.set('sede_id', nextSede)
    if (filtros.farmaciaId) params.set('farmacia_id', filtros.farmaciaId)
    if (nextArea) params.set('area_id', nextArea)
    return `/farmacia/reportes?${params.toString()}`
  }

  function styleHeaderRow(row: ExcelJS.Row, bgArgb = 'FF1E293B') {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 }
    row.height = 22
    row.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } }
      cell.alignment = { vertical: 'middle', horizontal: 'center' }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF334155' } },
        left: { style: 'thin', color: { argb: 'FF334155' } },
        bottom: { style: 'thin', color: { argb: 'FF334155' } },
        right: { style: 'thin', color: { argb: 'FF334155' } },
      }
    })
  }

  function addSheetBanner(
    sheet: ExcelJS.Worksheet,
    lastColLetter: string,
    title: string,
    bannerArgb: string
  ) {
    sheet.mergeCells(`A1:${lastColLetter}1`)
    const titleCell = sheet.getCell('A1')
    titleCell.value = title
    titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } }
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bannerArgb } }
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' }
    sheet.getRow(1).height = 28

    sheet.mergeCells(`A2:${lastColLetter}2`)
    const subCell = sheet.getCell('A2')
    subCell.value = `Período: ${filtros.desde} al ${filtros.hasta}  |  ${filtrosResumenTexto}  |  Generado por: ${userName}`
    subCell.font = { name: 'Arial', size: 9, italic: true, color: { argb: 'FF475569' } }
    subCell.alignment = { vertical: 'middle', horizontal: 'center' }
    sheet.getRow(2).height = 18

    sheet.addRow([])
  }

  // EXPORTAR A EXCEL (4 hojas: Gasto por Sede, Gasto por Área, Matriz Sede x Área, Top Insumos)
  async function exportToExcel() {
    try {
      setIsExportingExcel(true)
      const workbook = new ExcelJS.Workbook()
      workbook.creator = 'DentalLab Manager'
      workbook.created = new Date()

      // HOJA 1: Gasto por Sede
      const sheetSede = workbook.addWorksheet('Gasto por Sede')
      addSheetBanner(
        sheetSede,
        'J',
        'DENTALLAB — REPORTE DE GASTO EN INSUMOS POR SEDE INSTITUCIONAL',
        'FF6D28D9'
      )

      const sedeHeader = sheetSede.addRow([
        'Código Sede',
        'Nombre de Sede',
        'Ciudad',
        'Centro de Costo',
        'Áreas Activas',
        'Cant. Despachada',
        'Cant. Devuelta',
        'Valor Despachado (COP)',
        'Valor Devuelto (COP)',
        'Gasto Neto (COP)',
        '% Participación',
      ])
      sheetSede.unMergeCells('A1:J1')
      sheetSede.unMergeCells('A2:J2')
      sheetSede.mergeCells('A1:K1')
      sheetSede.mergeCells('A2:K2')
      styleHeaderRow(sedeHeader)

      consumoPorSede.forEach((r) => {
        const share = totales.gastoNeto > 0 ? r.gasto_neto / totales.gastoNeto : 0
        const row = sheetSede.addRow([
          r.sede_codigo,
          r.sede_nombre,
          r.ciudad || '-',
          r.centro_costo || '-',
          r.areas_activas,
          r.cant_despachada,
          r.cant_devuelta,
          r.valor_despachado,
          r.valor_devuelto,
          r.gasto_neto,
          share,
        ])
        row.getCell(5).numFmt = '#,##0'
        row.getCell(6).numFmt = '#,##0.00'
        row.getCell(7).numFmt = '#,##0.00'
        row.getCell(8).numFmt = '"$"#,##0'
        row.getCell(9).numFmt = '"$"#,##0'
        row.getCell(10).numFmt = '"$"#,##0'
        row.getCell(11).numFmt = '0.0%'
      })

      const totalSedeRow = sheetSede.addRow([
        'TOTAL GENERAL',
        '',
        '',
        '',
        '',
        totales.cantDespachada,
        totales.cantDevuelta,
        totales.valorDespachado,
        totales.valorDevuelto,
        totales.gastoNeto,
        1,
      ])
      totalSedeRow.font = { bold: true }
      totalSedeRow.getCell(6).numFmt = '#,##0.00'
      totalSedeRow.getCell(7).numFmt = '#,##0.00'
      totalSedeRow.getCell(8).numFmt = '"$"#,##0'
      totalSedeRow.getCell(9).numFmt = '"$"#,##0'
      totalSedeRow.getCell(10).numFmt = '"$"#,##0'
      totalSedeRow.getCell(11).numFmt = '0.0%'
      sheetSede.columns.forEach((col, i) => {
        col.width = i === 1 ? 30 : 18
      })

      // HOJA 2: Gasto por Área
      const sheetArea = workbook.addWorksheet('Gasto por Área')
      addSheetBanner(
        sheetArea,
        'J',
        'DENTALLAB — REPORTE DE GASTO EN INSUMOS POR ÁREA ASISTENCIAL',
        'FF0284C7'
      )

      const areaHeader = sheetArea.addRow([
        'Código Área',
        'Nombre del Área',
        'Centro de Costo',
        'Sedes con Consumo',
        'Cant. Despachada',
        'Cant. Devuelta',
        'Valor Despachado (COP)',
        'Valor Devuelto (COP)',
        'Gasto Neto (COP)',
        '% Participación',
      ])
      styleHeaderRow(areaHeader)

      consumoPorArea.forEach((r) => {
        const share = totales.gastoNeto > 0 ? r.gasto_neto / totales.gastoNeto : 0
        const row = sheetArea.addRow([
          r.area_codigo,
          r.area_nombre,
          r.centro_costo || '-',
          r.sedes_activas,
          r.cant_despachada,
          r.cant_devuelta,
          r.valor_despachado,
          r.valor_devuelto,
          r.gasto_neto,
          share,
        ])
        row.getCell(4).numFmt = '#,##0'
        row.getCell(5).numFmt = '#,##0.00'
        row.getCell(6).numFmt = '#,##0.00'
        row.getCell(7).numFmt = '"$"#,##0'
        row.getCell(8).numFmt = '"$"#,##0'
        row.getCell(9).numFmt = '"$"#,##0'
        row.getCell(10).numFmt = '0.0%'
      })

      const totalAreaRow = sheetArea.addRow([
        'TOTAL GENERAL',
        '',
        '',
        '',
        totales.cantDespachada,
        totales.cantDevuelta,
        totales.valorDespachado,
        totales.valorDevuelto,
        totales.gastoNeto,
        1,
      ])
      totalAreaRow.font = { bold: true }
      totalAreaRow.getCell(5).numFmt = '#,##0.00'
      totalAreaRow.getCell(6).numFmt = '#,##0.00'
      totalAreaRow.getCell(7).numFmt = '"$"#,##0'
      totalAreaRow.getCell(8).numFmt = '"$"#,##0'
      totalAreaRow.getCell(9).numFmt = '"$"#,##0'
      totalAreaRow.getCell(10).numFmt = '0.0%'
      sheetArea.columns.forEach((col, i) => {
        col.width = i === 1 ? 28 : 18
      })

      // HOJA 3: Matriz Cruzada Sede x Área
      const sheetMatriz = workbook.addWorksheet('Matriz Sede x Área')
      addSheetBanner(
        sheetMatriz,
        'J',
        'DENTALLAB — MATRIZ CRUZADA DE GASTO: SEDE × ÁREA ASISTENCIAL',
        'FF059669'
      )

      const matrizHeader = sheetMatriz.addRow([
        'Código Sede',
        'Sede',
        'Código Área',
        'Área',
        'Centro de Costo',
        'Cant. Despachada',
        'Cant. Devuelta',
        'Valor Despachado (COP)',
        'Valor Devuelto (COP)',
        'Gasto Neto (COP)',
        '% Participación',
      ])
      sheetMatriz.unMergeCells('A1:J1')
      sheetMatriz.unMergeCells('A2:J2')
      sheetMatriz.mergeCells('A1:K1')
      sheetMatriz.mergeCells('A2:K2')
      styleHeaderRow(matrizHeader)

      consumoSedeArea.forEach((r) => {
        const share = totales.gastoNeto > 0 ? r.gasto_neto / totales.gastoNeto : 0
        const row = sheetMatriz.addRow([
          r.sede_codigo,
          r.sede_nombre,
          r.area_codigo,
          r.area_nombre,
          r.centro_costo || '-',
          r.cant_despachada,
          r.cant_devuelta,
          r.valor_despachado,
          r.valor_devuelto,
          r.gasto_neto,
          share,
        ])
        row.getCell(6).numFmt = '#,##0.00'
        row.getCell(7).numFmt = '#,##0.00'
        row.getCell(8).numFmt = '"$"#,##0'
        row.getCell(9).numFmt = '"$"#,##0'
        row.getCell(10).numFmt = '"$"#,##0'
        row.getCell(11).numFmt = '0.0%'
      })

      const totalMatrizRow = sheetMatriz.addRow([
        'TOTAL GENERAL',
        '',
        '',
        '',
        '',
        totales.cantDespachada,
        totales.cantDevuelta,
        totales.valorDespachado,
        totales.valorDevuelto,
        totales.gastoNeto,
        1,
      ])
      totalMatrizRow.font = { bold: true }
      totalMatrizRow.getCell(6).numFmt = '#,##0.00'
      totalMatrizRow.getCell(7).numFmt = '#,##0.00'
      totalMatrizRow.getCell(8).numFmt = '"$"#,##0'
      totalMatrizRow.getCell(9).numFmt = '"$"#,##0'
      totalMatrizRow.getCell(10).numFmt = '"$"#,##0'
      totalMatrizRow.getCell(11).numFmt = '0.0%'
      sheetMatriz.columns.forEach((col, i) => {
        col.width = i === 1 || i === 3 ? 26 : 16
      })

      // HOJA 4: Top Insumos
      const sheetInsumos = workbook.addWorksheet('Top Insumos')
      addSheetBanner(
        sheetInsumos,
        'F',
        'DENTALLAB — TOP INSUMOS CON MAYOR CONSUMO EN EL PERÍODO',
        'FF0F172A'
      )
      const insHeader = sheetInsumos.addRow([
        'Código',
        'Insumo',
        'Categoría',
        'Unidad',
        'Cantidad Neta Consumida',
        'Gasto Total Neto (COP)',
      ])
      styleHeaderRow(insHeader)

      topInsumos.forEach((r) => {
        const row = sheetInsumos.addRow([
          r.material_codigo,
          r.material_nombre,
          r.categoria,
          r.unidad,
          r.cantidad_neta,
          r.valor_neto,
        ])
        row.getCell(5).numFmt = '#,##0.00'
        row.getCell(6).numFmt = '"$"#,##0'
      })
      sheetInsumos.columns.forEach((col, i) => {
        col.width = i === 1 ? 34 : 20
      })

      const buffer = await workbook.xlsx.writeBuffer()
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Reporte_Farmacia_Sedes_Areas_${filtros.desde}_${filtros.hasta}.xlsx`
      a.click()
      window.URL.revokeObjectURL(url)
    } catch (err: unknown) {
      alert('Error generando Excel: ' + (err instanceof Error ? err.message : 'Error desconocido'))
    } finally {
      setIsExportingExcel(false)
    }
  }

  // EXPORTAR A PDF
  function exportToPDF() {
    try {
      setIsExportingPDF(true)
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })

      // Encabezado
      doc.setFillColor(15, 23, 42)
      doc.rect(0, 0, 297, 27, 'F')
      doc.setFillColor(109, 40, 217)
      doc.rect(0, 25.5, 297, 1.5, 'F')

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(15)
      doc.setTextColor(255, 255, 255)
      doc.text('DENTALLAB MANAGER — REPORTE DE GASTO EN INSUMOS POR SEDE Y ÁREA', 14, 11)

      doc.setFontSize(8.5)
      doc.setFont('helvetica', 'normal')
      doc.text(
        `Período: ${filtros.desde} al ${filtros.hasta}   |   Emisión: ${new Date().toLocaleDateString('es-CO')}   |   Generado por: ${userName}`,
        14,
        17.5
      )
      doc.setTextColor(203, 213, 225)
      doc.text(`Alcance: ${filtrosResumenTexto}`, 14, 22.5)

      // KPIs Resumen
      doc.setFontSize(10)
      doc.setTextColor(30, 41, 59)
      doc.setFont('helvetica', 'bold')
      doc.text('Resumen Ejecutivo de Indicadores:', 14, 34)

      autoTable(doc, {
        startY: 37,
        theme: 'grid',
        head: [[
          'Gasto Neto Total',
          'Valor Despachado',
          'Valor Devuelto',
          'Tasa Devolución',
          'Solicitudes',
          'Sede Mayor Gasto',
          'Área Mayor Gasto',
        ]],
        body: [[
          fmtCOP(totales.gastoNeto),
          fmtCOP(totales.valorDespachado),
          fmtCOP(totales.valorDevuelto),
          `${tasaDevolucion}%`,
          totales.totalSolicitudes.toLocaleString('es-CO'),
          topSede ? `${topSede.sede_nombre} (${fmtCOP(topSede.gasto_neto)})` : '-',
          topArea ? `${topArea.area_nombre} (${fmtCOP(topArea.gasto_neto)})` : '-',
        ]],
        styles: { fontSize: 8, halign: 'center', textColor: [30, 41, 59] },
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
      })

      // 1. Tabla de Consumo por Sede
      const docWithTable = doc as jsPDF & {
        lastAutoTable: { finalY: number }
        internal: { getNumberOfPages: () => number }
      }
      const startYSede = docWithTable.lastAutoTable.finalY + 8
      doc.setFontSize(10)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(30, 41, 59)
      doc.text('1. Indicador de Gasto por Sede Institucional:', 14, startYSede)

      const sedeRows = consumoPorSede.map((r) => [
        r.sede_codigo,
        r.sede_nombre,
        r.ciudad || '-',
        r.centro_costo || '-',
        r.areas_activas.toString(),
        r.cant_despachada.toLocaleString('es-CO'),
        r.cant_devuelta.toLocaleString('es-CO'),
        fmtCOP(r.valor_despachado),
        fmtCOP(r.valor_devuelto),
        fmtCOP(r.gasto_neto),
        `${calcSharePct(r.gasto_neto, totales.gastoNeto).toFixed(1)}%`,
      ])

      autoTable(doc, {
        startY: startYSede + 3,
        theme: 'striped',
        head: [[
          'Código',
          'Sede',
          'Ciudad',
          'C. Costo',
          'Áreas',
          'Cant. Desp.',
          'Cant. Dev.',
          'Val. Despachado',
          'Val. Devuelto',
          'Gasto Neto',
          '% Part.',
        ]],
        body: sedeRows.length > 0 ? sedeRows : [['-', 'Sin movimientos en el período', '', '', '', '', '', '', '', '', '']],
        foot: consumoPorSede.length > 0
          ? [[
              'TOTAL',
              '',
              '',
              '',
              '',
              totales.cantDespachada.toLocaleString('es-CO'),
              totales.cantDevuelta.toLocaleString('es-CO'),
              fmtCOP(totales.valorDespachado),
              fmtCOP(totales.valorDevuelto),
              fmtCOP(totales.gastoNeto),
              '100%',
            ]]
          : undefined,
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [109, 40, 217], textColor: [255, 255, 255], fontStyle: 'bold' },
        footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
        columnStyles: {
          0: { fontStyle: 'bold', halign: 'center' },
          4: { halign: 'center' },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right' },
          8: { halign: 'right' },
          9: { halign: 'right', fontStyle: 'bold' },
          10: { halign: 'right' },
        },
      })

      // 2. Tabla de Consumo por Área
      const startYArea = docWithTable.lastAutoTable.finalY + 9
      doc.setFontSize(10)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(30, 41, 59)
      doc.text('2. Indicador de Gasto por Área Asistencial:', 14, startYArea)

      const areaRows = consumoPorArea.map((r) => [
        r.area_codigo,
        r.area_nombre,
        r.centro_costo || '-',
        r.sedes_activas.toString(),
        r.cant_despachada.toLocaleString('es-CO'),
        r.cant_devuelta.toLocaleString('es-CO'),
        fmtCOP(r.valor_despachado),
        fmtCOP(r.valor_devuelto),
        fmtCOP(r.gasto_neto),
        `${calcSharePct(r.gasto_neto, totales.gastoNeto).toFixed(1)}%`,
      ])

      autoTable(doc, {
        startY: startYArea + 3,
        theme: 'striped',
        head: [[
          'Código',
          'Área',
          'C. Costo',
          'Sedes',
          'Cant. Desp.',
          'Cant. Dev.',
          'Val. Despachado',
          'Val. Devuelto',
          'Gasto Neto',
          '% Part.',
        ]],
        body: areaRows.length > 0 ? areaRows : [['-', 'Sin movimientos en el período', '', '', '', '', '', '', '', '']],
        foot: consumoPorArea.length > 0
          ? [[
              'TOTAL',
              '',
              '',
              '',
              totales.cantDespachada.toLocaleString('es-CO'),
              totales.cantDevuelta.toLocaleString('es-CO'),
              fmtCOP(totales.valorDespachado),
              fmtCOP(totales.valorDevuelto),
              fmtCOP(totales.gastoNeto),
              '100%',
            ]]
          : undefined,
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [2, 132, 199], textColor: [255, 255, 255], fontStyle: 'bold' },
        footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
        columnStyles: {
          0: { fontStyle: 'bold', halign: 'center' },
          3: { halign: 'center' },
          4: { halign: 'right' },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right' },
          8: { halign: 'right', fontStyle: 'bold' },
          9: { halign: 'right' },
        },
      })

      // 3. Matriz Cruzada Sede × Área (en página nueva para lectura clara)
      doc.addPage()
      doc.setFontSize(10)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(30, 41, 59)
      doc.text('3. Matriz Cruzada de Gasto: Sede × Área Asistencial:', 14, 15)

      const matrizRows = consumoSedeArea.map((r) => [
        `${r.sede_codigo} — ${r.sede_nombre}`,
        `${r.area_codigo} — ${r.area_nombre}`,
        r.centro_costo || '-',
        r.cant_despachada.toLocaleString('es-CO'),
        r.cant_devuelta.toLocaleString('es-CO'),
        fmtCOP(r.valor_despachado),
        fmtCOP(r.valor_devuelto),
        fmtCOP(r.gasto_neto),
        `${calcSharePct(r.gasto_neto, totales.gastoNeto).toFixed(1)}%`,
      ])

      autoTable(doc, {
        startY: 19,
        theme: 'striped',
        head: [[
          'Sede',
          'Área',
          'C. Costo',
          'Cant. Desp.',
          'Cant. Dev.',
          'Val. Despachado',
          'Val. Devuelto',
          'Gasto Neto',
          '% Part.',
        ]],
        body: matrizRows.length > 0 ? matrizRows : [['Sin movimientos en el período', '', '', '', '', '', '', '', '']],
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold' },
        columnStyles: {
          3: { halign: 'right' },
          4: { halign: 'right' },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right', fontStyle: 'bold' },
          8: { halign: 'right' },
        },
      })

      // 4. Top Insumos
      const startYIns = docWithTable.lastAutoTable.finalY + 9
      const needsNewPageForIns = startYIns > 155
      if (needsNewPageForIns) {
        doc.addPage()
      }
      const insTitleY = needsNewPageForIns ? 15 : startYIns
      doc.setFontSize(10)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(30, 41, 59)
      doc.text('4. Top Insumos con Mayor Consumo en el Período:', 14, insTitleY)

      const insumoRows = topInsumos.map((i) => [
        i.material_codigo,
        i.material_nombre,
        i.categoria,
        i.unidad,
        i.cantidad_neta.toLocaleString('es-CO'),
        fmtCOP(i.valor_neto),
      ])

      autoTable(doc, {
        startY: insTitleY + 3,
        theme: 'striped',
        head: [['Código', 'Insumo', 'Categoría', 'Unidad', 'Cant. Neta', 'Gasto Total Valorizado']],
        body: insumoRows.length > 0 ? insumoRows : [['-', 'Sin consumos registrados', '', '', '', '']],
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
        columnStyles: {
          0: { fontStyle: 'bold', halign: 'center' },
          4: { halign: 'right' },
          5: { halign: 'right', fontStyle: 'bold' },
        },
      })

      // Pie de página con numeración
      const pageCount = docWithTable.internal.getNumberOfPages()
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i)
        doc.setFontSize(8)
        doc.setTextColor(150)
        doc.text(`Página ${i} de ${pageCount} — DentalLab Manager (Gasto por Sedes y Áreas)`, 14, 205)
      }

      doc.save(`Reporte_Farmacia_Sedes_Areas_${filtros.desde}_${filtros.hasta}.pdf`)
    } catch (err: unknown) {
      alert('Error generando PDF: ' + (err instanceof Error ? err.message : 'Error desconocido'))
    } finally {
      setIsExportingPDF(false)
    }
  }

  const showSedes = activeTab === 'todas' || activeTab === 'sedes'
  const showAreas = activeTab === 'todas' || activeTab === 'areas'
  const showMatriz = activeTab === 'todas' || activeTab === 'matriz'
  const showInsumos = activeTab === 'todas' || activeTab === 'insumos'

  const hasActiveScopeFilter = Boolean(filtros.sedeId || filtros.farmaciaId || filtros.areaId)

  return (
    <div className="space-y-6">
      {/* Barra Superior de Exportación y Alcance */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <span>📊</span>
            <span>Tablero de Indicadores Multi-Sede y por Área</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {hasActiveScopeFilter ? (
              <span className="text-violet-300 font-medium">{filtrosResumenTexto}</span>
            ) : (
              'Compara el gasto de insumos entre sedes institucionales, áreas asistenciales y su cruce detallado.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={exportToExcel}
            disabled={isExportingExcel}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium text-xs rounded-xl shadow-lg shadow-emerald-600/20 transition-all"
          >
            <span>📗</span>
            <span>{isExportingExcel ? 'Generando...' : 'Exportar Excel (4 hojas)'}</span>
          </button>
          <button
            type="button"
            onClick={exportToPDF}
            disabled={isExportingPDF}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-medium text-xs rounded-xl shadow-lg shadow-rose-600/20 transition-all"
          >
            <span>📕</span>
            <span>{isExportingPDF ? 'Generando...' : 'Exportar PDF'}</span>
          </button>
        </div>
      </div>

      {/* KPI Cards (5 tarjetas) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-500/15 via-slate-900 to-slate-900 border border-emerald-500/25">
          <p className="text-[11px] text-emerald-400 font-semibold uppercase tracking-wider">
            Gasto Total Neto
          </p>
          <p className="text-2xl font-bold text-white mt-1.5 font-mono">
            {fmtCOP(totales.gastoNeto)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            {totales.totalSolicitudes.toLocaleString('es-CO')} solicitudes en período
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-gradient-to-br from-violet-500/10 via-slate-900 to-slate-900 border border-violet-500/25">
          <p className="text-[11px] text-violet-400 font-semibold uppercase tracking-wider">
            📍 Sede Mayor Gasto
          </p>
          <p className="text-base font-bold text-white mt-1.5 truncate" title={topSede?.sede_nombre || '-'}>
            {topSede ? topSede.sede_nombre : 'Sin datos'}
          </p>
          <p className="text-xs text-violet-300 font-mono font-semibold mt-0.5">
            {topSede
              ? `${fmtCOP(topSede.gasto_neto)} (${calcSharePct(topSede.gasto_neto, totales.gastoNeto).toFixed(1)}%)`
              : '—'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-gradient-to-br from-sky-500/10 via-slate-900 to-slate-900 border border-sky-500/25">
          <p className="text-[11px] text-sky-400 font-semibold uppercase tracking-wider">
            🏢 Área Mayor Gasto
          </p>
          <p className="text-base font-bold text-white mt-1.5 truncate" title={topArea?.area_nombre || '-'}>
            {topArea ? topArea.area_nombre : 'Sin datos'}
          </p>
          <p className="text-xs text-sky-300 font-mono font-semibold mt-0.5">
            {topArea
              ? `${fmtCOP(topArea.gasto_neto)} (${calcSharePct(topArea.gasto_neto, totales.gastoNeto).toFixed(1)}%)`
              : '—'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
          <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
            Valor Despachado
          </p>
          <p className="text-xl font-bold text-sky-400 mt-1.5 font-mono">
            {fmtCOP(totales.valorDespachado)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {totales.cantDespachada.toLocaleString('es-CO')} unidades entregadas
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
          <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
            Devoluciones ({tasaDevolucion}%)
          </p>
          <p className="text-xl font-bold text-amber-400 mt-1.5 font-mono">
            {fmtCOP(totales.valorDevuelto)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {totales.cantDevuelta.toLocaleString('es-CO')} unidades reingresadas
          </p>
        </div>
      </div>

      {/* Selector de Vistas */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-900/80 border border-slate-800 rounded-2xl w-fit">
        {(
          [
            { id: 'todas', label: '📋 Vista Completa' },
            { id: 'sedes', label: `📍 Gasto por Sede (${consumoPorSede.length})` },
            { id: 'areas', label: `🏢 Gasto por Área (${consumoPorArea.length})` },
            { id: 'matriz', label: `🔀 Sede × Área (${consumoSedeArea.length})` },
            { id: 'insumos', label: `🔝 Top Insumos (${topInsumos.length})` },
          ] as { id: ViewTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              activeTab === t.id
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. TABLA INDICADOR: GASTO POR SEDE */}
      {showSedes && (
        <div className="bg-slate-900/60 border border-violet-500/20 rounded-2xl overflow-hidden p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>📍</span>
                <span>Indicador de Gasto por Sede Institucional</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Consolidado de despachos netos descontando devoluciones según la sede donde se realizó cada solicitud.
              </p>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-lg bg-violet-500/10 border border-violet-500/20 text-violet-300 font-medium">
              {consumoPorSede.length} sede(s) con movimientos
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-300">
              <thead className="bg-slate-950/80 text-xs uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Sede</th>
                  <th className="px-4 py-3">Ciudad / C. Costo</th>
                  <th className="px-4 py-3 text-center">Áreas</th>
                  <th className="px-4 py-3 text-right">Cant. Desp.</th>
                  <th className="px-4 py-3 text-right">Cant. Dev.</th>
                  <th className="px-4 py-3 text-right">Valor Despachado</th>
                  <th className="px-4 py-3 text-right">Valor Devuelto</th>
                  <th className="px-4 py-3 text-right">Gasto Neto Total</th>
                  <th className="px-4 py-3 text-right min-w-[140px]">% Participación</th>
                  <th className="px-3 py-3 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {consumoPorSede.map((r) => {
                  const pct = calcSharePct(r.gasto_neto, totales.gastoNeto)
                  const isLegacy = r.sede_id === 'sin_sede'
                  return (
                    <tr key={r.sede_id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-violet-400">{r.sede_codigo}</td>
                      <td className="px-4 py-3 font-semibold text-white">
                        {r.sede_nombre}
                        {isLegacy && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-400 font-normal">
                            Previo a multi-sede
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        <div>{r.ciudad || '—'}</div>
                        {r.centro_costo && (
                          <div className="text-[10px] font-mono text-slate-500">{r.centro_costo}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center font-mono text-slate-300">
                        {r.areas_activas}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300 font-mono">
                        {r.cant_despachada.toLocaleString('es-CO')}
                      </td>
                      <td className="px-4 py-3 text-right text-amber-400 font-mono">
                        {r.cant_devuelta > 0 ? r.cant_devuelta.toLocaleString('es-CO') : '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">
                        {fmtCOP(r.valor_despachado)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-400">
                        {r.valor_devuelto > 0 ? fmtCOP(r.valor_devuelto) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400 text-sm">
                        {fmtCOP(r.gasto_neto)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-end gap-1">
                          <span className="font-mono font-semibold text-violet-300">
                            {pct.toFixed(1)}%
                          </span>
                          <div className="w-24 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-400 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <a
                          href={buildDrillUrl({ sede_id: r.sede_id })}
                          className="inline-flex items-center px-2 py-1 rounded-lg bg-slate-800 hover:bg-violet-600/30 text-violet-300 text-[11px] font-medium transition-colors"
                          title="Filtrar todo el tablero por esta sede"
                        >
                          Ver →
                        </a>
                      </td>
                    </tr>
                  )
                })}

                {consumoPorSede.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-12 text-center text-slate-500">
                      No se registran despachos ni consumos en el período seleccionado.
                    </td>
                  </tr>
                )}
              </tbody>
              {consumoPorSede.length > 0 && (
                <tfoot className="bg-slate-950 font-bold border-t border-slate-700 text-xs text-white">
                  <tr>
                    <td colSpan={4} className="px-4 py-3">TOTAL GENERAL SEDES</td>
                    <td className="px-4 py-3 text-right font-mono">{totales.cantDespachada.toLocaleString('es-CO')}</td>
                    <td className="px-4 py-3 text-right font-mono text-amber-400">{totales.cantDevuelta.toLocaleString('es-CO')}</td>
                    <td className="px-4 py-3 text-right font-mono">{fmtCOP(totales.valorDespachado)}</td>
                    <td className="px-4 py-3 text-right font-mono text-amber-400">{fmtCOP(totales.valorDevuelto)}</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-400 text-sm">{fmtCOP(totales.gastoNeto)}</td>
                    <td className="px-4 py-3 text-right font-mono">100%</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* 2. TABLA INDICADOR: GASTO POR ÁREA */}
      {showAreas && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>🏢</span>
                <span>Indicador de Gasto por Área Asistencial</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Consumo total valorizado por área clínica o administrativa dentro del filtro seleccionado.
              </p>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-300 font-medium">
              {consumoPorArea.length} área(s) con movimientos
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-300">
              <thead className="bg-slate-950/80 text-xs uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Área</th>
                  <th className="px-4 py-3">C. Costo</th>
                  <th className="px-4 py-3 text-center">Sedes</th>
                  <th className="px-4 py-3 text-right">Cant. Desp.</th>
                  <th className="px-4 py-3 text-right">Cant. Dev.</th>
                  <th className="px-4 py-3 text-right">Valor Despachado</th>
                  <th className="px-4 py-3 text-right">Valor Devuelto</th>
                  <th className="px-4 py-3 text-right">Gasto Neto Total</th>
                  <th className="px-4 py-3 text-right min-w-[140px]">% Participación</th>
                  <th className="px-3 py-3 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {consumoPorArea.map((r) => {
                  const pct = calcSharePct(r.gasto_neto, totales.gastoNeto)
                  return (
                    <tr key={r.area_id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-sky-400">{r.area_codigo}</td>
                      <td className="px-4 py-3 font-medium text-white">{r.area_nombre}</td>
                      <td className="px-4 py-3 text-slate-400">{r.centro_costo || '-'}</td>
                      <td className="px-4 py-3 text-center font-mono text-slate-300">
                        {r.sedes_activas}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300 font-mono">
                        {r.cant_despachada.toLocaleString('es-CO')}
                      </td>
                      <td className="px-4 py-3 text-right text-amber-400 font-mono">
                        {r.cant_devuelta > 0 ? r.cant_devuelta.toLocaleString('es-CO') : '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">
                        {fmtCOP(r.valor_despachado)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-400">
                        {r.valor_devuelto > 0 ? fmtCOP(r.valor_devuelto) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400 text-sm">
                        {fmtCOP(r.gasto_neto)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-end gap-1">
                          <span className="font-mono font-semibold text-sky-300">
                            {pct.toFixed(1)}%
                          </span>
                          <div className="w-24 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <a
                          href={buildDrillUrl({ area_id: r.area_id })}
                          className="inline-flex items-center px-2 py-1 rounded-lg bg-slate-800 hover:bg-sky-600/30 text-sky-300 text-[11px] font-medium transition-colors"
                          title="Filtrar todo el tablero por esta área"
                        >
                          Ver →
                        </a>
                      </td>
                    </tr>
                  )
                })}

                {consumoPorArea.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-12 text-center text-slate-500">
                      No se registran despachos ni consumos en el período seleccionado.
                    </td>
                  </tr>
                )}
              </tbody>
              {consumoPorArea.length > 0 && (
                <tfoot className="bg-slate-950 font-bold border-t border-slate-700 text-xs text-white">
                  <tr>
                    <td colSpan={4} className="px-4 py-3">TOTAL GENERAL ÁREAS</td>
                    <td className="px-4 py-3 text-right font-mono">{totales.cantDespachada.toLocaleString('es-CO')}</td>
                    <td className="px-4 py-3 text-right font-mono text-amber-400">{totales.cantDevuelta.toLocaleString('es-CO')}</td>
                    <td className="px-4 py-3 text-right font-mono">{fmtCOP(totales.valorDespachado)}</td>
                    <td className="px-4 py-3 text-right font-mono text-amber-400">{fmtCOP(totales.valorDevuelto)}</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-400 text-sm">{fmtCOP(totales.gastoNeto)}</td>
                    <td className="px-4 py-3 text-right font-mono">100%</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* 3. MATRIZ CRUZADA: GASTO POR SEDE × ÁREA */}
      {showMatriz && (
        <div className="bg-slate-900/60 border border-emerald-500/20 rounded-2xl overflow-hidden p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>🔀</span>
                <span>Matriz Cruzada: Desglose de Gasto por Sede × Área</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Permite auditar exactamente cuánto gastó cada área dentro de cada sede institucional.
              </p>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 font-medium">
              {consumoSedeArea.length} combinación(es) Sede × Área
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-300">
              <thead className="bg-slate-950/80 text-xs uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Sede</th>
                  <th className="px-4 py-3">Área Asistencial</th>
                  <th className="px-4 py-3">C. Costo</th>
                  <th className="px-4 py-3 text-right">Cant. Desp.</th>
                  <th className="px-4 py-3 text-right">Cant. Dev.</th>
                  <th className="px-4 py-3 text-right">Valor Despachado</th>
                  <th className="px-4 py-3 text-right">Valor Devuelto</th>
                  <th className="px-4 py-3 text-right">Gasto Neto</th>
                  <th className="px-4 py-3 text-right">% del Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {consumoSedeArea.map((r) => {
                  const pct = calcSharePct(r.gasto_neto, totales.gastoNeto)
                  return (
                    <tr key={r.key} className="hover:bg-slate-800/30 transition-colors">
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/25 text-violet-300 font-semibold">
                          <span>📍</span>
                          <span>{r.sede_nombre}</span>
                        </span>
                        <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                          {r.sede_codigo}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-white">{r.area_nombre}</span>
                        <span className="ml-1.5 text-[10px] font-mono text-sky-400">
                          {r.area_codigo}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-400">{r.centro_costo || '-'}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">
                        {r.cant_despachada.toLocaleString('es-CO')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-400">
                        {r.cant_devuelta > 0 ? r.cant_devuelta.toLocaleString('es-CO') : '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">
                        {fmtCOP(r.valor_despachado)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-400">
                        {r.valor_devuelto > 0 ? fmtCOP(r.valor_devuelto) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400 text-sm">
                        {fmtCOP(r.gasto_neto)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-300">
                        {pct.toFixed(1)}%
                      </td>
                    </tr>
                  )
                })}

                {consumoSedeArea.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      No hay combinaciones Sede × Área con consumos en este período.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. TABLA: TOP INSUMOS MÁS CONSUMIDOS */}
      {showInsumos && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden p-5 space-y-3">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <span>🔝</span>
            <span>Top Insumos con Mayor Consumo en el Período</span>
          </h3>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-300">
              <thead className="bg-slate-950/80 text-xs uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Insumo</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Unidad</th>
                  <th className="px-4 py-3 text-right">Cant. Neta Consumida</th>
                  <th className="px-4 py-3 text-right">Costo Total Neto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {topInsumos.map((i) => (
                  <tr key={i.material_id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="px-4 py-3 font-mono font-bold text-sky-400">{i.material_codigo}</td>
                    <td className="px-4 py-3 font-medium text-white">{i.material_nombre}</td>
                    <td className="px-4 py-3 text-slate-400">{i.categoria}</td>
                    <td className="px-4 py-3 text-slate-400">{i.unidad}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-200">
                      {i.cantidad_neta.toLocaleString('es-CO')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400">
                      {fmtCOP(i.valor_neto)}
                    </td>
                  </tr>
                ))}

                {topInsumos.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No hay consumos de insumos registrados en el período.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
