/* The host's greeting for personal links (138, owner 13.12: "גם ככה הם
 * יכולים לשנות אותו"). One line on the EVENT, shown at the top of the
 * invitation, the site and the RSVP form when a guest opens their own link —
 * so it is offered in both the invitation and the site editors, the same
 * value in each.
 *
 * Prefilled with the default; a host who empties the field gets the default
 * on the guest's page (the placeholder shows it). Nothing is stored until
 * the host types — so the default can still improve for every event that
 * never changed it. */
import Field from "../ui/Field.jsx";
import DraftText from "../ui/DraftText.jsx";
import PersonalGreeting from "../guest/PersonalGreeting.jsx";
import base from "../../styles/screenBase.module.css";
import { DEFAULT_PERSONAL_GREETING, PERSONAL_GREETING_MAX } from "../../utils/personalGreeting.js";

const SAMPLE_NAME = "משפחת כהן";

export default function PersonalGreetingField({ ev, patchEvent }) {
  const stored = typeof ev?.personalGreeting === "string" ? ev.personalGreeting : null;
  return (
    <div data-greeting-field="">
      <Field label="פנייה אישית לאורח"
        hint="מופיעה בראש ההזמנה, האתר וטופס אישור ההגעה כשהאורח נכנס מהקישור האישי שלו. {שם} מתחלף בשם שלו.">
        <DraftText className={base.input} value={stored ?? DEFAULT_PERSONAL_GREETING}
          placeholder={DEFAULT_PERSONAL_GREETING} maxLength={PERSONAL_GREETING_MAX}
          onCommit={v => patchEvent(e => ({ ...e, personalGreeting: v }))} />
      </Field>
      <p className={base.fieldHint}>
        אצל {SAMPLE_NAME} זה ייראה כך: „<PersonalGreeting template={stored} name={SAMPLE_NAME} />”
      </p>
    </div>
  );
}
