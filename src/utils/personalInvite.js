/**
 * The personal invitation a host sends one guest from the guest list or the
 * RSVP screen (138): the invitation stage's own link (checklist 88 — the
 * designed invitation when it can take an answer, else the RSVP form), made
 * personal with the guest's token.
 */
import { linkForStage, renderTemplate } from "../data/messageSequence.js";
import { messageSignature } from "../data/company.js";
import { personalize } from "./guestLink.js";

export const PERSONAL_INVITE_TEMPLATE =
  "היי {{שם}}! 💛\nאתם מוזמנים ל{{אירוע}}.\nכל הפרטים ואישור הגעה כאן:\n{{קישור}}";

/** The guest's personal address, or "" when the event has no page to send. */
export function personalInviteUrl(ev, guest, origin) {
  return personalize(linkForStage("invitation", ev, origin), guest?.linkToken);
}

/** The whole message, signature included. */
export function personalInviteMessage(ev, guest, origin) {
  return renderTemplate(PERSONAL_INVITE_TEMPLATE, {
    event: ev, guest, link: personalInviteUrl(ev, guest, origin),
  }) + messageSignature();
}

/**
 * Record the invitation as sent for the messages screen's sequence — and the
 * guest's personal link as sent, which is what lets the list say "לא פתח"
 * (review 13.12). One patch, so the two never disagree.
 */
export function markInvitationSent(patchEvent, guestId) {
  const at = Date.now();
  patchEvent(e => ({
    ...e,
    guests: (e.guests || []).map(g => (g?.id === guestId ? { ...g, linkSentAt: at } : g)),
    messagesSent: {
      ...(e.messagesSent || {}),
      invitation: { ...((e.messagesSent || {}).invitation || {}), [guestId]: at },
    },
  }));
}
