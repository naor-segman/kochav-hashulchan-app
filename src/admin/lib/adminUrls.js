/* Addresses the panel sends people to (WORKPLAN 176, spec §4.3).

   The panel runs on its own site (admin-site/, spec D4), so a link or an
   emailed redirect that means "the customer site" cannot be built from
   location.origin — on the admin site that is the admin site. One constant,
   so the day the customer domain changes there is one line to change.

   Track 3 adds the guest-page URL builders here, reused from the customer
   helpers rather than re-invented. */
import { COMPANY } from "../../data/company.js";

export const CUSTOMER_ORIGIN = COMPANY.site;

/** Where a password-reset email sends the customer: the customer site's own screen. */
export const CUSTOMER_RESET_URL = `${CUSTOMER_ORIGIN}/reset-password`;
