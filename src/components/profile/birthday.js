export const months = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];
export function birthdayText(date, scope = "all") {
  if (!date || scope === "self") return "";
  return (
    date.day +
    " " +
    months[date.month - 1] +
    (date.year && scope === "all" ? " " + date.year : "")
  );
}

const forms = new Intl.PluralRules("ru");
const ageWords = { one: "год", few: "года", many: "лет" };

export function profileBirthday(date, scope, today = new Date()) {
  const visible = birthdayText(date, scope);
  if (!visible || scope !== "all" || !date.year) return visible;
  const month = today.getMonth() + 1;
  const before =
    month < date.month || (month === date.month && today.getDate() < date.day);
  const age = today.getFullYear() - date.year - Number(before);
  if (age < 0) return "";
  return visible + " года (" + age + " " + ageWords[forms.select(age)] + ")";
}
