import { Capacitor } from '@capacitor/core'
import { formatCurrency, formatDateTime } from '@/utils/formatters'

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean)
  if (!words.length) return ['']
  const lines = []
  let current = words[0]
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate
    } else {
      lines.push(current)
      current = words[i]
    }
  }
  lines.push(current)
  return lines
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    return
  }
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

/**
 * Render a clean high-resolution (2x) PNG image of a receipt using HTML5 Canvas.
 * Works 100% offline with zero external dependencies.
 */
export function renderReceiptToDataUrl({ transaction, business, receiptSettings } = {}) {
  const scale = 2
  const width = 420
  const padX = 28
  const innerW = width - padX * 2

  const items = Array.isArray(transaction?.items) ? transaction.items : []
  const customerName =
    transaction?.customer ||
    transaction?.customerSnapshot?.name ||
    'Walk-in Customer'
  const customerPhone =
    transaction?.customerSnapshot?.phone &&
    transaction.customerSnapshot.phone !== customerName
      ? transaction.customerSnapshot.phone
      : ''

  const paymentStatus = String(
    transaction?.paymentStatus || transaction?.payment_status || transaction?.status || 'paid',
  ).toLowerCase()
  const isUnpaid = paymentStatus === 'unpaid' || paymentStatus === 'pending' || paymentStatus === 'tempo'
  const statusText = isUnpaid ? 'BELUM LUNAS' : 'LUNAS'

  const businessName = business?.name || 'Net Kasir'
  const outletName = business?.outlet || ''
  const address = business?.address || receiptSettings?.address || ''
  const phone = business?.phone || ''
  const footerText = receiptSettings?.footer || 'Terima kasih atas kunjungan Anda!'

  // Measure pass using a scratch canvas
  const scratch = document.createElement('canvas')
  const sctx = scratch.getContext('2d')
  sctx.font = '600 13px system-ui, -apple-system, sans-serif'

  let estimatedHeight = 255
  if (outletName) estimatedHeight += 20
  if (address) estimatedHeight += wrapCanvasText(sctx, address, innerW).length * 16 + 4
  if (phone) estimatedHeight += 18
  if (customerPhone) estimatedHeight += 20
  for (const item of items) {
    const name = item.name || item.serviceName || 'Item'
    estimatedHeight += wrapCanvasText(sctx, name, innerW - 90).length * 18 + 24
    if (item.variant_summary || item.variantSummary) estimatedHeight += 16
  }
  if (Number(transaction?.tax) > 0) estimatedHeight += 22
  if (String(transaction?.paymentMethod || '').toLowerCase() === 'cash' && transaction?.cashReceived != null) {
    estimatedHeight += 48
  }
  estimatedHeight += wrapCanvasText(sctx, footerText, innerW).length * 18 + 160

  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = estimatedHeight * scale
  const ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)

  // Card background
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, estimatedHeight)

  // Top accent bar
  const grad = ctx.createLinearGradient(0, 0, width, 0)
  grad.addColorStop(0, '#4945D6')
  grad.addColorStop(1, '#10B981')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, 6)

  let y = 34
  ctx.textAlign = 'center'

  // Business name
  ctx.fillStyle = '#111827'
  ctx.font = '800 20px system-ui, -apple-system, sans-serif'
  ctx.fillText(businessName.toUpperCase(), width / 2, y)
  y += 22

  if (outletName) {
    ctx.fillStyle = '#4B5563'
    ctx.font = '600 13px system-ui, -apple-system, sans-serif'
    ctx.fillText(outletName, width / 2, y)
    y += 18
  }

  if (address) {
    ctx.fillStyle = '#6B7280'
    ctx.font = '400 11px system-ui, -apple-system, sans-serif'
    for (const line of wrapCanvasText(ctx, address, innerW)) {
      ctx.fillText(line, width / 2, y)
      y += 15
    }
  }

  if (phone) {
    ctx.fillStyle = '#6B7280'
    ctx.font = '400 11px system-ui, -apple-system, sans-serif'
    ctx.fillText(phone, width / 2, y)
    y += 18
  }

  // Status pill
  y += 6
  const pillW = isUnpaid ? 112 : 84
  const pillH = 24
  ctx.fillStyle = isUnpaid ? '#FEF3C7' : '#D1FAE5'
  drawRoundedRect(ctx, (width - pillW) / 2, y - 16, pillW, pillH, 12)
  ctx.fill()
  ctx.fillStyle = isUnpaid ? '#B45309' : '#047857'
  ctx.font = '700 11px system-ui, -apple-system, sans-serif'
  ctx.fillText(`• ${statusText}`, width / 2, y)
  y += 24

  // Dashed divider helper
  function drawDivider() {
    ctx.save()
    ctx.strokeStyle = '#E5E7EB'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(padX, y)
    ctx.lineTo(width - padX, y)
    ctx.stroke()
    ctx.restore()
    y += 18
  }

  function drawKeyValue(label, value, { bold = false, mono = false, color = '#111827', size = 12 } = {}) {
    ctx.textAlign = 'left'
    ctx.fillStyle = '#6B7280'
    ctx.font = `500 ${size}px system-ui, -apple-system, sans-serif`
    ctx.fillText(label, padX, y)

    ctx.textAlign = 'right'
    ctx.fillStyle = color
    ctx.font = `${bold ? '700' : '600'} ${size}px ${mono ? 'ui-monospace, monospace' : 'system-ui, -apple-system, sans-serif'}`
    ctx.fillText(String(value ?? '-'), width - padX, y)
    y += 20
  }

  drawDivider()

  drawKeyValue('Invoice', transaction?.invoiceNumber || transaction?.id || '-', { bold: true, mono: true })
  drawKeyValue('Tanggal', formatDateTime(transaction?.createdAt || new Date().toISOString()))
  drawKeyValue('Customer', customerName, { bold: true })
  if (customerPhone) {
    drawKeyValue('No. HP', customerPhone, { mono: true })
  }
  drawKeyValue('Metode Pembayaran', String(transaction?.paymentMethod || '-').toUpperCase(), { bold: true })

  y += 4
  drawDivider()

  // Items
  for (const item of items) {
    const name = item.name || item.serviceName || 'Item'
    const qty = Number(item.qty ?? item.quantity) || 1
    const price = Number(item.price ?? item.unitPrice) || 0
    const lineTotal = item.subtotal != null ? Number(item.subtotal) : price * qty
    const unitRaw = item.kind === 'service' ? (item.pricingUnit || item.unit || '') : (item.unit || item.pricingUnit || '')
    const unitSuffix = unitRaw && unitRaw.toLowerCase() !== 'pcs' ? ` ${unitRaw}` : ''

    ctx.textAlign = 'left'
    ctx.fillStyle = '#111827'
    ctx.font = '700 13px system-ui, -apple-system, sans-serif'
    for (const line of wrapCanvasText(ctx, name, innerW - 90)) {
      ctx.fillText(line, padX, y)
      y += 17
    }

    const variant = item.variant_summary || item.variantSummary
    if (variant) {
      ctx.fillStyle = '#6B7280'
      ctx.font = '400 11px system-ui, -apple-system, sans-serif'
      ctx.fillText(variant, padX, y)
      y += 15
    }

    ctx.textAlign = 'left'
    ctx.fillStyle = '#6B7280'
    ctx.font = '400 12px system-ui, -apple-system, sans-serif'
    ctx.fillText(`${qty}${unitSuffix} x ${formatCurrency(price)}`, padX, y)

    ctx.textAlign = 'right'
    ctx.fillStyle = '#111827'
    ctx.font = '700 12px system-ui, -apple-system, sans-serif'
    ctx.fillText(formatCurrency(lineTotal), width - padX, y)
    y += 22
  }

  drawDivider()

  drawKeyValue('Subtotal', formatCurrency(transaction?.subtotal ?? transaction?.total ?? 0))
  drawKeyValue('Diskon', formatCurrency(transaction?.discount ?? 0))
  if (Number(transaction?.tax) > 0) {
    drawKeyValue('Pajak', formatCurrency(transaction.tax))
  }

  // Total box
  y += 2
  ctx.fillStyle = '#F9FAFB'
  drawRoundedRect(ctx, padX, y - 16, innerW, 38, 12)
  ctx.fill()

  ctx.textAlign = 'left'
  ctx.fillStyle = '#111827'
  ctx.font = '800 15px system-ui, -apple-system, sans-serif'
  ctx.fillText('TOTAL', padX + 12, y + 8)

  ctx.textAlign = 'right'
  ctx.fillText(formatCurrency(transaction?.total ?? 0), width - padX - 12, y + 8)
  y += 38

  if (String(transaction?.paymentMethod || '').toLowerCase() === 'cash' && transaction?.cashReceived != null) {
    drawKeyValue('Uang Diterima', formatCurrency(transaction.cashReceived))
    drawKeyValue('Kembalian', formatCurrency(transaction.changeAmount ?? 0), { bold: true, color: '#047857' })
  }

  y += 10
  ctx.textAlign = 'center'
  ctx.fillStyle = '#6B7280'
  ctx.font = '500 11px system-ui, -apple-system, sans-serif'
  for (const line of wrapCanvasText(ctx, footerText, innerW)) {
    ctx.fillText(line, width / 2, y)
    y += 16
  }

  // Crop canvas tightly to final content height
  const finalHeight = Math.max(y + 18, 220)
  const out = document.createElement('canvas')
  out.width = width * scale
  out.height = finalHeight * scale
  const octx = out.getContext('2d')
  octx.fillStyle = '#ffffff'
  octx.fillRect(0, 0, out.width, out.height)
  octx.drawImage(canvas, 0, 0, width * scale, finalHeight * scale, 0, 0, width * scale, finalHeight * scale)

  return out.toDataURL('image/png')
}

/**
 * Download receipt PNG to browser Downloads or save/share to Android Gallery.
 */
export async function downloadReceiptImage({ transaction, business, receiptSettings } = {}) {
  const dataUrl = renderReceiptToDataUrl({ transaction, business, receiptSettings })
  const safeInv = String(transaction?.invoiceNumber || transaction?.id || 'struk')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 48)
  const fileName = `Struk-${safeInv}.png`

  if (Capacitor.isNativePlatform()) {
    const base64Data = dataUrl.split(',')[1]
    const { Filesystem, Directory } = await import('@capacitor/filesystem')

    // Try saving directly to Pictures/NetKasir (visible in Android Gallery)
    let savedUri = null
    try {
      const writeRes = await Filesystem.writeFile({
        path: `Pictures/NetKasir/${fileName}`,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      })
      savedUri = writeRes.uri
    } catch {
      const fallbackRes = await Filesystem.writeFile({
        path: fileName,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      })
      savedUri = fallbackRes.uri
    }

    // Open Android share sheet as well if saved to Cache so user can save to Gallery or send via WhatsApp
    try {
      const { Share } = await import('@capacitor/share')
      await Share.share({
        title: `Struk ${transaction?.invoiceNumber || ''}`.trim(),
        files: savedUri ? [savedUri] : undefined,
        url: savedUri || undefined,
      })
    } catch {
      // File already saved even if user cancels share sheet
    }

    return { ok: true, fileName, uri: savedUri }
  }

  // Web browser direct PNG download
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  return { ok: true, fileName }
}
