const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today, 9:40 AM" / "Yesterday, 6:15 PM" / "Monday, 8:30 AM" / "3 Dec, 8:30 AM", in the browser's time zone. */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  const day =
    days === 0 ? "Today" : days === 1 ? "Yesterday" : days > 1 && days < 7 ? weekday.format(d) : dayMonth.format(d);
  return `${day}, ${time.format(d)}`;
}
