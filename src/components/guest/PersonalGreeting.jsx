import { greetingParts } from "../../utils/personalGreeting.js";

/**
 * The host's greeting with the guest's name in it (138) — the name in <bdi>,
 * so a Latin or numeric name cannot reorder the Hebrew around it.
 */
export default function PersonalGreeting({ template, name }) {
  return greetingParts(template, name).map((p, i) =>
    typeof p === "string" ? <span key={i}>{p}</span> : <bdi key={i}>{p.name}</bdi>);
}
