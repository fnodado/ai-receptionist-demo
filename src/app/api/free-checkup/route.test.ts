import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { submitFreeCheckup, streamChat } = vi.hoisted(() => ({ submitFreeCheckup: vi.fn(), streamChat: vi.fn() }));

vi.mock("@/lib/free-checkup-service", () => ({
  submitFreeCheckup,
  outcomeNote: (o: { status: string }) => `note:${o.status}`,
}));
vi.mock("@/lib/chat-http", () => ({
  rateLimited: () => null,
  streamChat,
  errorResponse: (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status }),
}));

import { POST } from "./route";

const form = {
  fullName: "Maria Santos",
  mobile: "0917 123 4567",
  email: "maria@example.com",
  slot: "2026-12-14T10:00",
  privacyConsent: true,
  marketingOptIn: true,
};
const messages = [{ role: "user", content: "I've sent my details for the free check-up." }];
const req = (body: unknown) =>
  new Request("http://localhost/api/free-checkup", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  submitFreeCheckup.mockReset();
  streamChat.mockReset();
  streamChat.mockResolvedValue(new Response("ok"));
});

describe("POST /api/free-checkup", () => {
  it("saves a valid form and streams the reply with the outcome note", async () => {
    submitFreeCheckup.mockResolvedValue({ status: "created", reference: "BDS-ABC123" });
    const res = await POST(req({ messages, form }));
    expect(res.status).toBe(200);
    expect(submitFreeCheckup).toHaveBeenCalledWith(expect.objectContaining({ mobile: "09171234567", privacyConsent: true }));
    expect(streamChat).toHaveBeenCalledWith(messages, { notes: ["note:created"] });
  });

  it("already claimed still gets a reply (from the receptionist)", async () => {
    submitFreeCheckup.mockResolvedValue({ status: "already_claimed" });
    await POST(req({ messages, form }));
    expect(streamChat).toHaveBeenCalledWith(messages, { notes: ["note:already_claimed"] });
  });

  it("slot taken: 409 with the contract body, no streaming", async () => {
    submitFreeCheckup.mockResolvedValue({ status: "slot_taken" });
    const res = await POST(req({ messages, form }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: "slot_taken", message: "Sorry, that time was just taken. Please pick another time." },
    });
    expect(streamChat).not.toHaveBeenCalled();
  });

  it("rejects the old free-text field", async () => {
    const res = await POST(req({ messages, form: { ...form, slot: undefined, preferredDatetime: "Saturday morning" } }));
    expect(res.status).toBe(400);
    expect(submitFreeCheckup).not.toHaveBeenCalled();
  });

  it("without consent: 400, nothing saved", async () => {
    const res = await POST(req({ messages, form: { ...form, privacyConsent: false } }));
    expect(res.status).toBe(400);
    expect(submitFreeCheckup).not.toHaveBeenCalled();
  });

  it("invalid mobile: 400 with a friendly message", async () => {
    const res = await POST(req({ messages, form: { ...form, mobile: "12" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/mobile/);
  });
});
