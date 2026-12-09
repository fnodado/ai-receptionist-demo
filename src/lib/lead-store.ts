import "server-only";

import { JWT } from "google-auth-library";

/** Where free check-up requests are stored. Swappable (Google Sheets now, a CRM later). */
export interface LeadStore {
  readonly mode: "sheets" | "memory";
  /** All existing data rows (without the header row). */
  rows(): Promise<string[][]>;
  append(row: string[]): Promise<void>;
}

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];
// No tab name: A1 ranges without one use the first sheet, so renaming the tab never breaks saving.
const RANGE = "A:L";

class SheetsLeadStore implements LeadStore {
  readonly mode = "sheets" as const;
  private readonly auth: JWT;

  constructor(
    email: string,
    key: string,
    private readonly sheetId: string,
  ) {
    // Vercel env vars keep the key's newlines as literal "\n".
    this.auth = new JWT({ email, key: key.replace(/\\n/g, "\n"), scopes: SCOPES });
  }

  private async call(path: string, init?: RequestInit): Promise<Response> {
    const { token } = await this.auth.getAccessToken();
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${this.sheetId}/values/${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`sheets_http_${res.status}`);
    return res;
  }

  async rows(): Promise<string[][]> {
    const data = (await (await this.call(RANGE)).json()) as { values?: string[][] };
    return (data.values ?? []).slice(1);
  }

  async append(row: string[]): Promise<void> {
    // RAW: values are stored as typed text, never evaluated as formulas.
    await this.call(`${RANGE}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST",
      body: JSON.stringify({ values: [row] }),
    });
  }
}

/** Local/dev fallback when Google credentials are not set. Per process only. */
class MemoryLeadStore implements LeadStore {
  readonly mode = "memory" as const;
  private readonly data: string[][] = [];
  async rows() {
    return this.data;
  }
  async append(row: string[]) {
    this.data.push(row);
  }
}

let store: LeadStore | null = null;

export function getLeadStore(): LeadStore {
  if (store) return store;
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY;
  const sheetId = process.env.LEADS_SHEET_ID;
  store = email && key && sheetId ? new SheetsLeadStore(email, key, sheetId) : new MemoryLeadStore();
  return store;
}
