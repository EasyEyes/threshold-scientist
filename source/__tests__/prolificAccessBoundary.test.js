import { checkProlificGroupAccess } from "../components/ProlificAccessAction";

describe("compilation access boundary", () => {
  beforeEach(() => {
    global.fetch = jest.fn();
    AbortSignal.timeout = () => new AbortController().signal;
    AbortSignal.any = (signals) => signals[0];
  });
  it.each(["member", "outside", "disabled"])(
    "allows the explicit %s outcome",
    async (status) => {
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ status }),
      });
      await expect(
        checkProlificGroupAccess(
          "scientist",
          "project",
          new AbortController().signal,
        ),
      ).resolves.toEqual({ status });
      expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
        projectId: "project",
      });
    },
  );
  it.each([
    {},
    { status: "unexpected" },
    { status: "nonmember", projectId: "other" },
  ])("rejects malformed or inconsistent access", async (result) => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => result });
    await expect(
      checkProlificGroupAccess(
        "scientist",
        "project",
        new AbortController().signal,
      ),
    ).rejects.toThrow("unavailable");
  });
  it("preserves token rejection", async () => {
    global.fetch.mockResolvedValue({ status: 401 });
    await expect(
      checkProlificGroupAccess(
        "scientist",
        "project",
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "invalid_token" });
  });
});
