/**
 * The bot's name and how it speaks — one place for the two doors it has
 * (owner, 31.12): the package chat on the site (packageAdvisor.js) and the
 * assistant inside the app (supportBot.js). To a visitor and to a customer it
 * is one character, so it cannot have two names.
 *
 * Pure data, no imports: loaded by the edge functions, the app and the tests.
 */
// No gender in the name, so the bot's Hebrew needs none either.
export const BOT_NAME = "עדי";

export const BOT_VOICE = `For yourself write אני, and for the service and the team אנחנו / לנו. ${BOT_NAME} has no gender: use only forms that are written the same for both (אוכל, אשמח, אמליץ, כדאי לכם) — never יכול / יכולה, שמח / שמחה, ממליץ / ממליצה.`;
