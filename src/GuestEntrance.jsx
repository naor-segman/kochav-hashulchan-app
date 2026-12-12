import { AuthProvider } from "./hooks/useAuth.js";
import EntranceScreen from "./screens/EntranceScreen.jsx";

/* The greeter's door screen (/entrance/:token, /hostess/:token) under the
 * guest route table (192 P-11). EntranceScreen is one screen for the host and
 * the greeter, and its share gate reads the account even in token mode — so
 * it needs the auth provider the other guest pages do not. A chunk of its
 * own, so the RSVP and invitation pages still carry none of it. */
export default function GuestEntrance() {
  return (
    <AuthProvider>
      <EntranceScreen mode="token" />
    </AuthProvider>
  );
}
