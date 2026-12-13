import type { PresenceActivity } from "../messaging/presence";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const relative = new Intl.RelativeTimeFormat("ru");
const localDate = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
const preciseDate = new Intl.DateTimeFormat("ru", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function presenceText(
  activity: PresenceActivity | undefined,
  now: number,
) {
  if (!activity) return "";
  if (activity.online) return "в сети";
  if (activity.lastSeenAt === null) return "не в сети";
  const age = Math.max(0, now - activity.lastSeenAt);
  if (age < MINUTE) return "в сети недавно";
  if (age < HOUR)
    return `в сети ${relative.format(-Math.floor(age / MINUTE), "minute")}`;
  if (age < DAY)
    return `в сети ${relative.format(-Math.floor(age / HOUR), "hour")}`;
  const date = new Date(activity.lastSeenAt);
  const format =
    date.getFullYear() === new Date(now).getFullYear()
      ? localDate
      : preciseDate;
  return `в сети ${format.format(date)}`;
}

export function presenceTitle(activity: PresenceActivity | undefined) {
  return activity?.lastSeenAt
    ? preciseDate.format(activity.lastSeenAt)
    : undefined;
}
