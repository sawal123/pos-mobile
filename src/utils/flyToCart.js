/**
 * Smooth, GPU-accelerated Fly-to-Cart animation for POS menu additions.
 * Respects `prefers-reduced-motion` and works on both mobile floating cart
 * and tablet/desktop side cart panels.
 */
export function triggerFlyToCart({ sourceEl = null, product = null, targetEl = null } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    } catch {
      // ignore in jsdom/test environments
    }
  }

  const origin = resolveOriginRect(sourceEl)
  if (!origin) return

  const resolvedTarget = targetEl || findVisibleCartTarget()
  if (!resolvedTarget) return

  const targetRect = resolvedTarget.getBoundingClientRect()
  if (targetRect.width === 0 && targetRect.height === 0) return

  const size = 44
  const startX = origin.left + origin.width / 2 - size / 2
  const startY = origin.top + origin.height / 2 - size / 2
  const endX = targetRect.left + targetRect.width / 2 - size / 2
  const endY = targetRect.top + targetRect.height / 2 - size / 2

  const deltaX = endX - startX
  const deltaY = endY - startY
  const midX = deltaX * 0.5
  const arcLift = Math.min(84, Math.max(36, Math.abs(deltaX) * 0.14 + 32))
  const midY = Math.min(0, deltaY) * 0.5 - arcLift

  const flyer = document.createElement('div')
  flyer.setAttribute('aria-hidden', 'true')
  flyer.style.position = 'fixed'
  flyer.style.left = `${startX}px`
  flyer.style.top = `${startY}px`
  flyer.style.width = `${size}px`
  flyer.style.height = `${size}px`
  flyer.style.borderRadius = '14px'
  flyer.style.pointerEvents = 'none'
  flyer.style.zIndex = '9999'
  flyer.style.display = 'flex'
  flyer.style.alignItems = 'center'
  flyer.style.justifyContent = 'center'
  flyer.style.overflow = 'hidden'
  flyer.style.willChange = 'transform, opacity'
  flyer.style.boxShadow = '0 12px 24px rgba(73, 69, 214, 0.35)'

  if (product?.imageData) {
    flyer.style.border = '2px solid #4945D6'
    flyer.style.backgroundColor = '#ffffff'
    const img = document.createElement('img')
    img.src = product.imageData
    img.alt = ''
    img.style.width = '100%'
    img.style.height = '100%'
    img.style.objectFit = 'cover'
    flyer.appendChild(img)
  } else {
    flyer.style.backgroundColor = '#4945D6'
    flyer.style.color = '#ffffff'
    flyer.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>'
  }

  document.body.appendChild(flyer)

  if (typeof flyer.animate !== 'function') {
    flyer.remove()
    return
  }

  const anim = flyer.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      { transform: `translate3d(${midX}px, ${midY}px, 0) scale(0.82)`, opacity: 0.96, offset: 0.45 },
      { transform: `translate3d(${deltaX}px, ${deltaY}px, 0) scale(0.32)`, opacity: 0.15 },
    ],
    {
      duration: 460,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    },
  )

  anim.onfinish = () => {
    flyer.remove()
    pulseCartTarget(resolvedTarget)
  }
  anim.oncancel = () => {
    flyer.remove()
  }
}

function resolveOriginRect(sourceEl) {
  if (!sourceEl || typeof sourceEl.getBoundingClientRect !== 'function') return null
  const rect = sourceEl.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  return rect
}

function findVisibleCartTarget() {
  const selectors = [
    '[data-testid="desktop-cart-count-badge"]',
    '[data-testid="mobile-cart-summary"]',
  ]
  for (const selector of selectors) {
    const el = document.querySelector(selector)
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return el
  }
  return null
}

function pulseCartTarget(targetEl) {
  if (!targetEl || typeof targetEl.animate !== 'function') return
  targetEl.animate(
    [
      { transform: 'scale(1)' },
      { transform: 'scale(1.18)' },
      { transform: 'scale(1)' },
    ],
    {
      duration: 210,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    },
  )
}
