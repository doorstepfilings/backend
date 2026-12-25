/** Shared payment-to-service ID normalization. Ignore missing/invalid legacy IDs. */
export function resolvePaymentServiceIds(payment: {
  notes?: unknown;
  userServiceId?: unknown;
}): number[] {
  const notes =
    payment.notes &&
    typeof payment.notes === 'object' &&
    !Array.isArray(payment.notes)
      ? (payment.notes as Record<string, unknown>)
      : {};
  const cartIds: unknown[] = Array.isArray(notes.cart_item_ids)
    ? notes.cart_item_ids
    : [];
  const candidates: unknown[] = [...cartIds, payment.userServiceId];
  const ids = candidates.flatMap((value) => {
    if (
      typeof value !== 'number' &&
      !(typeof value === 'string' && /^\d+$/.test(value.trim()))
    )
      return [];
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? [id] : [];
  });
  return [...new Set(ids)];
}
