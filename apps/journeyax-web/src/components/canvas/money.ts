/** Money as the server states it: the order's or quote's own symbol and currency, never a guess. */
export function formatMoney(amount: number | null | undefined, symbol?: string, currency?: string, zeroIsUnknown = false): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return 'Price on request';
  if (amount === 0 && zeroIsUnknown) return 'Price on request';
  const figure = amount.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 });
  return `${symbol || '$'}${figure}${currency ? ` ${currency}` : ''}`;
}

// Support and commerce use the exact order number, including its prefix and case.
// Earlier messages can still contain a shortened reference. Resolve it only
// when it identifies exactly one order already seen in this tab.
const knownOrders = new Map<string, string | undefined>();
export function rememberOrder(orderId: string | undefined | null): void {
  if (!orderId) return;
  const legacy = orderId.slice(-8).toUpperCase();
  if (!knownOrders.has(legacy)) knownOrders.set(legacy, orderId);
  else if (knownOrders.get(legacy) !== orderId) knownOrders.set(legacy, undefined);
}
export function orderIdForRef(ref: string): string | undefined {
  return knownOrders.get(String(ref).toUpperCase());
}
