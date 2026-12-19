export function formatIBAN(value) {
  const compact = (value ?? "").replace(/\s/g, "");
  return compact.replace(/.{4}(?=.)/g, "$& ");
}
