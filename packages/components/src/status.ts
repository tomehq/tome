export const statusColor = {
  red: "var(--tome-red, #b01919)",
  amber: "var(--tome-amber, #854d0e)",
  green: "var(--tome-green, #166534)",
  blue: "var(--tome-blue, #1d4ed8)",
  violet: "var(--tome-violet, #6d28d9)",
  orange: "var(--tome-orange, #9a3412)",
  gray: "var(--tome-gray, #4b5563)",
};

export function tint(color: string) {
  return `color-mix(in srgb, ${color} 10%, transparent)`;
}
