import { describe, expect, it } from "vitest";
import { expiresLabel, inviteLink, pendingInvites, type InviteRow } from "./invites";

describe("inviteLink", () => {
  it("is the Invite page under this site's origin, with the token", () => {
    expect(inviteLink("https://chores.example", "ab12")).toBe("https://chores.example/invite/ab12");
  });
});

const now = new Date("2026-12-17T12:00:00Z");
const row = (over: Partial<InviteRow>): InviteRow => ({
  id: "i1",
  email: "sam@example.com",
  created_at: "2026-12-17T11:00:00Z",
  expires_at: "2026-12-24T11:00:00Z",
  used_at: null,
  cancelled_at: null,
  ...over,
});

describe("pendingInvites", () => {
  it("lists only Invites that are not used, cancelled or expired, newest first", () => {
    const list = pendingInvites(
      [
        row({ id: "old", created_at: "2026-12-15T09:00:00Z", expires_at: "2026-12-22T09:00:00Z" }),
        row({ id: "used", used_at: "2026-12-17T11:30:00Z" }),
        row({ id: "cancelled", cancelled_at: "2026-12-17T11:30:00Z" }),
        row({ id: "expired", created_at: "2026-12-10T11:00:00Z", expires_at: "2026-12-17T11:00:00Z" }),
        row({ id: "new" }),
      ],
      now,
    );
    expect(list.map((i) => i.id)).toEqual(["new", "old"]);
  });
});

describe("expiresLabel", () => {
  const at = (hoursFromNow: number) => new Date(now.getTime() + hoursFromNow * 3_600_000).toISOString();

  it("counts whole days left, rounding up, so a new Invite says 7 days", () => {
    expect(expiresLabel(at(7 * 24 - 0.01), now)).toBe("Expires in 7 days");
    expect(expiresLabel(at(25), now)).toBe("Expires in 2 days");
    expect(expiresLabel(at(24), now)).toBe("Expires in 1 day");
  });

  it("counts hours on the last day, and says when under an hour is left", () => {
    expect(expiresLabel(at(23.5), now)).toBe("Expires in 24 hours");
    expect(expiresLabel(at(1), now)).toBe("Expires in 1 hour");
    expect(expiresLabel(at(0.5), now)).toBe("Expires in under an hour");
  });

  it("says Expired once the time has passed", () => {
    expect(expiresLabel(at(0), now)).toBe("Expired");
  });
});
