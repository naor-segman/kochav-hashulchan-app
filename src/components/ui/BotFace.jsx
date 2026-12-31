import mika from "../../assets/mika.webp?inline";

/* מיקה — the bot's face: one picture for the floating button, the app's chat
 * and the package chat. The owner picked it of three on 31.12 ("1 יפה תשתמש
 * בו"), after the first drawing ("אחת המכוערות"). An illustration made for
 * this (Canva), of nobody: a real person's photograph on a bot would say that
 * a person is answering. Inside the script (`?inline`), so an app opened
 * offline never shows a broken image where the help is. */
export default function BotFace({ size = 44, className }) {
  return <img className={className} src={mika} width={size} height={size} alt="" draggable="false" data-bot-face />;
}
