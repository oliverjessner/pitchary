// Match calculateInvoice: quantities have six decimals, unit prices four.
// A total can only be edited if rounding the new line returns the same cents.
function scaled(value, precision) {
  const match = /^(\d{1,12})(?:[,.](\d+))?$/.exec(String(value).trim());
  const fraction = match?.[2] || "";
  if (!match || fraction.length > precision) return null;
  return BigInt(match[1] + fraction.padEnd(precision, "0"));
}

export function priceForTotal(total, quantity) {
  const cents = scaled(total, 2);
  const units = scaled(quantity, 6);
  if (!units || cents === null) return null;
  const price = (cents * 100_000_000n + units / 2n) / units;
  if (
    price >= 10n ** 16n ||
    (price * units + 50_000_000n) / 100_000_000n !== cents
  )
    return null;
  const fraction = String(price % 10000n)
    .padStart(4, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");
  return `${price / 10000n}.${fraction}`;
}
