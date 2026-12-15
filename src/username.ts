export const USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/;

export function normalizeUsername(input: string) {
  return input.trim().replace(/^@/, "").toLowerCase();
}

export function parseUsername(input: string, current?: string | null) {
  const username = normalizeUsername(input);
  let error = "";
  if (!input.trim()) {
    if (current) error = "ник нельзя оставить пустым.";
  } else if (!USERNAME_PATTERN.test(username)) {
    error = "введи от 3 до 32 символов. подойдут латинские буквы, цифры и _";
  }
  return { username, error };
}
