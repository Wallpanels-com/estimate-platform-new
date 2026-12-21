// Only production invites use the short domain. Staging and local QA stay isolated.
// Keep /i# so the mail service still verifies each link against the addressee.
export function interviewLink(token: string, origin = window.location.origin) {
  const base =
    origin === "https://estimate-platform-production.up.railway.app"
      ? "https://wpvi.up.railway.app"
      : origin;
  return base + "/i#" + token;
}
