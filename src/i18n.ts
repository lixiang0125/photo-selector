import type zh from "../locale/zh-CN.json";
export type Key = keyof typeof zh;
const files = import.meta.glob<typeof zh>("../locale/*.json", {
  eager: true,
  import: "default",
});
export const locales = Object.fromEntries(
  Object.entries(files).map(([file, messages]) => [
    file.split("/").pop()!.slice(0, -5),
    messages,
  ]),
);
const saved = localStorage.getItem("language");
let language =
  saved && Object.hasOwnProperty.call(locales, saved) ? saved : "zh-CN";
export function currentLanguage() {
  return language;
}
export function selectLanguage(next: string) {
  language = next;
  document.documentElement.lang = next;
  document.title = locales[next].appName;
  localStorage.setItem("language", next);
}
selectLanguage(language);
export function t(key: Key, params: Record<string, string | number> = {}) {
  const dict = locales[language];
  const one = (key + "One") as Key;
  const value = params.count === 1 && one in dict ? dict[one] : dict[key];
  return value.replace(/\{(\w+)\}/g, (match, name) =>
    String(params[name] ?? match),
  );
}
