import { normalizeCustomerPhone } from '@/utils/customerPhone'

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function extractRawName(transaction, snapshot) {
  if (!transaction) return ''
  const directCustomer =
    typeof transaction.customer === 'string'
      ? transaction.customer
      : transaction.customer && typeof transaction.customer === 'object'
        ? transaction.customer.name
        : ''

  return (
    cleanText(directCustomer) ||
    cleanText(transaction.customerName) ||
    cleanText(transaction.customer_name) ||
    cleanText(transaction.guestName) ||
    cleanText(transaction.guest_name) ||
    cleanText(snapshot?.name)
  )
}

function extractRawPhone(transaction, snapshot) {
  if (!transaction) return ''
  const directCustomerPhone =
    transaction.customer && typeof transaction.customer === 'object'
      ? transaction.customer.phone
      : ''

  return (
    cleanText(snapshot?.phone) ||
    cleanText(transaction.customerPhone) ||
    cleanText(transaction.customer_phone) ||
    cleanText(directCustomerPhone)
  )
}

/**
 * Resolve customer name and phone number for a transaction or order.
 * If the transaction only stored a member ID or phone number, resolves the
 * registered member's name and phone from customerStore when available.
 */
export function resolveTransactionCustomer(transaction, customerStore = null, fallbackName = 'Walk-in Customer') {
  if (!transaction) {
    return {
      name: fallbackName,
      phone: '',
      displayPhone: '',
      isMember: false,
    }
  }

  const snapshot = transaction.customerSnapshot || transaction.customer_snapshot || null
  const rawId = transaction.customerId || transaction.customer_id || snapshot?.id || null
  const rawName = extractRawName(transaction, snapshot)
  const rawPhone = extractRawPhone(transaction, snapshot)

  let member = null
  if (customerStore) {
    if (rawId && typeof customerStore.getCustomerById === 'function') {
      member = customerStore.getCustomerById(rawId)
    }
    if (!member && rawPhone && typeof customerStore.lookupByPhone === 'function') {
      member = customerStore.lookupByPhone(rawPhone)?.customer ?? null
    }
    if (!member && rawName && normalizeCustomerPhone(rawName) && typeof customerStore.lookupByPhone === 'function') {
      member = customerStore.lookupByPhone(rawName)?.customer ?? null
    }
  }

  const phone =
    rawPhone ||
    cleanText(member?.phone) ||
    (rawName && normalizeCustomerPhone(rawName) ? rawName : '')

  const name =
    cleanText(member?.name) ||
    (rawName && rawName !== fallbackName ? rawName : '') ||
    rawName ||
    fallbackName

  const normalizedPhone = normalizeCustomerPhone(phone)
  const normalizedName = normalizeCustomerPhone(name)
  const isDuplicatePhoneAsName =
    Boolean(phone) &&
    (phone === name || (Boolean(normalizedPhone) && normalizedPhone === normalizedName))

  return {
    name,
    phone,
    displayPhone: isDuplicatePhoneAsName ? '' : phone,
    isMember: Boolean(member),
  }
}
