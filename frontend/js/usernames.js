/** Public player label. Telegram usernames change, so always show the ID. */
export function idText(userId = null) {
  if (userId === null || userId === undefined || userId === '') return '';
  return `ID ${userId}`;
}
