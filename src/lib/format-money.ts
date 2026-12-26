const cents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const whole = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

/** A true minus sign lines up with the digits; a hyphen does not. */
function withMinus(text: string) {
  return text.replace("-", "−");
}

export function formatMoney(value: number) {
  return withMinus(cents.format(Math.round(value * 100) === 0 ? 0 : value));
}

export function formatWholeMoney(value: number) {
  const rounded = Math.round(value);
  return withMinus(whole.format(rounded === 0 ? 0 : rounded));
}

/** For changes, where the direction matters: +$143, −$807, $0. */
export function formatMoneyChange(value: number) {
  const text = formatWholeMoney(value);
  return Math.round(value) > 0 ? `+${text}` : text;
}
