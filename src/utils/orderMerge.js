/**
 * Determines whether an existing order/transaction can still have items merged
 * or added to it from POS.
 *
 * Business rule:
 * - Paid (Lunas) and cancelled (Batal) transactions CANNOT be merged.
 * - Unpaid (Belum Lunas) transactions — whether still "Proses" or already "Siap" — CAN be merged.
 */
export function canMergeOrAddOrder(transaction) {
  if (!transaction) return false

  const orderStatus = String(transaction.orderStatus ?? transaction.order_status ?? '')
    .trim()
    .toLowerCase()
  const paymentStatus = String(
    transaction.paymentStatus ?? transaction.payment_status ?? transaction.status ?? '',
  )
    .trim()
    .toLowerCase()

  if (
    orderStatus === 'batal' ||
    orderStatus === 'cancelled' ||
    paymentStatus === 'batal' ||
    paymentStatus === 'cancelled'
  ) {
    return false
  }

  return (
    paymentStatus === 'unpaid' ||
    paymentStatus === 'pending' ||
    paymentStatus === 'tempo' ||
    paymentStatus === 'belum lunas'
  )
}
