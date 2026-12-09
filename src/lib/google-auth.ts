import "server-only";

import { JWT } from "google-auth-library";

const clients = new Map<string, JWT>();

/** True when the Google service account env vars are set. */
export function googleCredsConfigured(): boolean {
  return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY);
}

/** Service-account access token for the given scopes. Throws if creds are missing or Google refuses. */
export async function googleAccessToken(scopes: string[]): Promise<string> {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !key) throw new Error("google_creds_missing");
  const id = `${email}|${scopes.join(" ")}`;
  let client = clients.get(id);
  if (!client) {
    // Vercel env vars keep the key's newlines as literal "\n".
    client = new JWT({ email, key: key.replace(/\\n/g, "\n"), scopes });
    clients.set(id, client);
  }
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("google_token_missing");
  return token;
}
