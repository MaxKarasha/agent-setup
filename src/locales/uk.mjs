// Ukrainian phrase packs. Runtime imports: none.

// JS `\b` knows only ASCII word characters, so Cyrillic boundaries are spelled with Unicode lookarounds.
// `прод` means the production environment as a whole word (also with a case ending, or as `продакшн`), not `продукт`.
const NOT_LETTER_BEFORE = '(?<![\\p{L}\\p{N}_])';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{N}_])';
const PROD = new RegExp(`${NOT_LETTER_BEFORE}(?:прод(?:[аиіу]|ом|ові|ів)?|продакш(?:е?н)\\p{L}*)${NOT_LETTER_AFTER}`, 'iu');

export const safety = [/ніколи/i, /не можна/i, /заборон/i, PROD, /(секрет|пароль|токен)/i];

export const overBroad = [
  /перед (будь-яким|будь-якою|кожним|кожною) (редагуванням|правкою|зміною|задачею)/i,
  /завжди (читай|прочитай)/i,
  /перед плануванням/i,
];
